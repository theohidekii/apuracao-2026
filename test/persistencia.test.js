'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { criarPersistencia } = require('../server/persistencia');

// banco falso: guarda os upserts e responde às leituras de município
function bancoFalso({ base = {}, falhar = 0 } = {}) {
  const tab = { resultados: new Map(), resultados_municipios: new Map() }, chamadas = [];
  let falhas = falhar;
  return {
    tab, chamadas,
    from: t => ({
      upsert: async (linhas, opt) => {
        chamadas.push({ t, n: [].concat(linhas).length, opt });
        if (falhas > 0) { falhas--; return { error: { message: 'queda de rede' } }; }
        [].concat(linhas).forEach(l => tab[t].set(opt.onConflict.split(',').map(k => l[k]).join('|'), l));
        return { error: null };
      },
      select: () => ({ match: f => ({ maybeSingle: async () => ({ data: base[`${f.cargo}|${f.turno}|${f.uf}`] ? { dados: JSON.parse(JSON.stringify(base[`${f.cargo}|${f.turno}|${f.uf}`])) } : null, error: null }) }) })
    })
  };
}
const evento = (extra = {}) => ({ tipo: 'escopo', cargo: 'presidente', escopo: 'sp', turno: 1, resumo: { idg: '9', gerado: '05/10/2026 12:51:47', secoes: 100, eleitorado: 1000, lista: [{ sq: '1', n: '13', nm: 'LULA', partido: 'PT', votos: 600, pct: 60, st: '' }, { sq: '2', n: '22', nm: 'X', partido: 'PL', votos: 400, pct: 40, st: '2º turno' }] }, ...extra });

test('um arquivo novo vira uma linha em resultados (escopo em maiúsculas, lista no formato do site)', async () => {
  const db = bancoFalso(), p = new EventEmitter(), pers = criarPersistencia({ db, poller: p, intervalo: 5 });
  p.emit('atualizacao', evento());
  await new Promise(r => setTimeout(r, 40)); await pers.flush();
  const l = db.tab.resultados.get('2026|presidente|1|SP');
  assert.ok(l, 'linha gravada'); assert.equal(l.idg, '9'); assert.equal(l.secoes, 100); assert.equal(l.eleitorado, 1000);
  assert.deepEqual(l.lista[0], { sq: '1', n: '13', nm: 'LULA', partido: 'PT', votos: 600, st: '' });
  assert.ok(!('pct' in l.lista[0]), 'só os campos que o site usa');
  assert.equal(db.chamadas[0].opt.onConflict, 'ano,cargo,turno,escopo');
  pers.parar();
});

test('várias atualizações do mesmo escopo viram uma só gravação (vale a última)', async () => {
  const db = bancoFalso(), p = new EventEmitter(), pers = criarPersistencia({ db, poller: p, intervalo: 30 });
  p.emit('atualizacao', evento()); p.emit('atualizacao', evento({ resumo: { ...evento().resumo, idg: '10' } })); p.emit('atualizacao', evento({ escopo: 'mg' }));
  await new Promise(r => setTimeout(r, 120));
  assert.equal(db.chamadas.length, 1, 'um upsert em lote');
  assert.equal(db.chamadas[0].n, 2);
  assert.equal(db.tab.resultados.get('2026|presidente|1|SP').idg, '10');
  pers.parar();
});

test('município: mescla com o que já está no banco sem apagar os outros municípios', async () => {
  const db = bancoFalso({ base: { 'presidente|1|SP': { '71072': [['13', 5], ['22', 4]], '50008': [['13', 9]] } } }), p = new EventEmitter(), pers = criarPersistencia({ db, poller: p, intervalo: 5 });
  p.emit('atualizacao', evento({ tipo: 'municipio', cod: '71072', resumo: { ...evento().resumo, lista: [{ n: '13', votos: 70 }, { n: '22', votos: 0 }, { n: '30', votos: 3 }] } }));
  await new Promise(r => setTimeout(r, 60)); await pers.flush();
  const l = db.tab.resultados_municipios.get('2026|presidente|1|SP');
  assert.deepEqual(l.dados['71072'], [['13', 70], ['30', 3]], 'sem candidato de 0 voto');
  assert.deepEqual(l.dados['50008'], [['13', 9]], 'o outro município continua lá');
  assert.equal(db.chamadas.find(c => c.t === 'resultados_municipios').opt.onConflict, 'ano,cargo,turno,uf');
  pers.parar();
});

test('código do município sem zeros à esquerda, como no site', async () => {
  const db = bancoFalso(), p = new EventEmitter(), pers = criarPersistencia({ db, poller: p, intervalo: 5 });
  p.emit('atualizacao', evento({ tipo: 'municipio', cod: '01120', escopo: 'ac' }));
  await new Promise(r => setTimeout(r, 40)); await pers.flush();
  assert.ok(db.tab.resultados_municipios.get('2026|presidente|1|AC').dados['1120']);
  pers.parar();
});

test('falha de rede: a linha volta para a fila e é gravada na tentativa seguinte', async () => {
  const db = bancoFalso({ falhar: 1 }), p = new EventEmitter(), pers = criarPersistencia({ db, poller: p, intervalo: 5 });
  p.emit('atualizacao', evento());
  await new Promise(r => setTimeout(r, 25));
  assert.equal(pers.estado().erros >= 1, true);
  await new Promise(r => setTimeout(r, 80)); await pers.flush();
  assert.ok(db.tab.resultados.get('2026|presidente|1|SP'), 'gravou na segunda tentativa');
  assert.equal(pers.estado().pendentes, 0);
  pers.parar();
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Poller } = require('../server/poller');
const { fx, mutar, novaGeracao, subir, caminho, espera, ate } = require('./fake-tse');

const BR = caminho('6257', '0001', 'br'), SP = caminho('6257', '0001', 'sp');

// poller de teste: só Presidente em br e sp, sem pausas
async function montar(extra = {}) {
  const tse = await subir();
  tse.publicar(BR, fx('presidente-br.json'));
  tse.publicar(SP, fx('presidente-br.json'));
  tse.publicar('/comum/config/ele-c.json', fx('ele-c.json'));
  const p = new Poller({ base: tse.url, eleicoes: { fed: '6257', est: '6259' }, cargos: ['presidente'], escoposPor: { presidente: ['br', 'sp'] }, maxRps: 500, intervalo: 0, recuoInicial: 60, recuoMax: 200, ...extra });
  p.parado = false;
  const eventos = []; p.on('atualizacao', e => eventos.push(e));
  return { tse, p, eventos, fim: () => { p.parar(); return tse.fechar(); } };
}

test('primeiro ciclo: cada arquivo vira um evento e os dados ficam guardados', async () => {
  const { p, eventos, fim, tse } = await montar();
  const r = await p.uma();
  assert.equal(r.novos, 2); assert.equal(eventos.length, 2);
  assert.deepEqual(eventos.map(e => e.escopo).sort(), ['br', 'sp']);
  assert.equal(p.estado().cargos.presidente.br.lista[0].votos, 56104503);
  assert.equal(eventos[0].resumo.turno, 1);
  await fim();
});

test('segundo ciclo sem mudança: 304 e nenhum evento (não reprocessa nada)', async () => {
  const { p, eventos, fim, tse } = await montar();
  await p.uma(); eventos.length = 0;
  const r = await p.uma();
  assert.equal(r.novos, 0); assert.equal(eventos.length, 0);
  assert.equal(tse.stats.h304, 2, 'os dois arquivos devem responder 304');
  await fim();
});

test('GATILHO: arquivo novo no TSE gera exatamente um evento, só do escopo que mudou', async () => {
  const { p, eventos, fim, tse } = await montar();
  await p.uma(); eventos.length = 0;
  const antes = Date.now();
  tse.publicar(SP, novaGeracao(fx('presidente-br.json'), 5000));     // o TSE republica só o de SP
  await p.uma();
  assert.equal(eventos.length, 1);
  assert.equal(eventos[0].escopo, 'sp');
  assert.equal(eventos[0].resumo.lista[0].votos, 56104503 + 5000);
  assert.ok(eventos[0].detectadoEm >= antes && eventos[0].detectadoEm - antes < 1000, 'detectado em menos de 1 s');
  assert.equal(p.estado().cargos.presidente.br.lista[0].votos, 56104503, 'o outro escopo não muda');
  await fim();
});

test('mesmo idg com ETag diferente não gera evento (reenvio idêntico)', async () => {
  const { p, eventos, fim, tse } = await montar();
  await p.uma(); eventos.length = 0;
  tse.publicar(BR, mutar(fx('presidente-br.json'), () => {}));   // mesmo conteúdo, bytes reformatados => ETag novo, idg igual
  await p.uma();
  assert.equal(eventos.length, 0);
  await fim();
});

test('arquivo ainda não publicado (404) não derruba o ciclo e é pego quando aparecer', async () => {
  const { p, eventos, fim, tse } = await montar();
  tse.remover(SP);
  const r1 = await p.uma();
  assert.equal(r1.novos, 1); assert.equal(r1.falhas, 0);        // 404 não é falha
  eventos.length = 0;
  tse.publicar(SP, fx('presidente-br.json'));                    // o TSE publica
  const r2 = await p.uma();
  assert.equal(r2.novos, 1); assert.equal(eventos[0].escopo, 'sp');
  await fim();
});

test('429: pausa o ciclo, avisa e volta sozinho depois do recuo', async () => {
  const { p, eventos, fim, tse } = await montar({ concorrencia: 1 });   // uma requisição por vez: só a primeira toma o 429
  const pausas = []; p.on('pausa', e => pausas.push(e));
  p.n = 1;                                                              // pula a descoberta do índice neste ciclo
  tse.bloquear(1);
  const r1 = await p.uma();
  assert.equal(r1.novos, 0);
  assert.equal(pausas.length >= 1, true); assert.equal(p.total429 >= 1, true);
  assert.equal(p.estado().ultimoErro, null, '429 não vira erro de dados');
  const reqs = tse.stats.reqs;
  await p.uma();                                                  // ainda em recuo: não insiste
  assert.equal(tse.stats.reqs, reqs, 'não faz requisições durante o recuo');
  await espera(p.recuoInicial + 80);                              // passou o recuo
  const r3 = await p.uma();
  assert.equal(r3.novos, 2);
  await fim();
});

test('o recuo cresce a cada 429 seguido e respeita o teto', async () => {
  const { p, fim, tse } = await montar({ recuoInicial: 40, recuoMax: 100 });
  tse.bloquear(50);
  const ms = []; p.on('pausa', e => ms.push(e.ms));
  for (let i = 0; i < 4; i++) { await p.uma(); await espera(130); }
  assert.ok(ms.length >= 3);
  assert.equal(ms[0], 40); assert.equal(ms[1], 80); assert.ok(ms.every(v => v <= 100));
  await fim();
});

test('limitador de taxa: respeita o máximo de requisições por segundo', async () => {
  const { p, fim } = await montar({ maxRps: 20 });
  const t0 = Date.now();
  for (let i = 0; i < 6; i++) await p.espaco();
  assert.ok(Date.now() - t0 >= 5 * 50 - 15, 'seis requisições a 20/s levam >= ~250 ms: levou ' + (Date.now() - t0));
  await fim();
});

test('2º turno: o índice ganha uma eleição nova e o poller troca para ela', async () => {
  const { p, fim, tse } = await montar({ eleicoes: {} });
  tse.publicar('/comum/config/ele-c.json', fx('ele-c.json'));
  const trocas = []; p.on('eleicao', e => trocas.push(e));
  await p.descobrir();
  assert.deepEqual(trocas.map(t => [t.tipo, t.eleicao, t.turno]).sort(), [['est', '6259', 1], ['fed', '6257', 1]]);
  await p.descobrir(); assert.equal(trocas.length, 2, 'sem mudança, sem evento');
  tse.publicar('/comum/config/ele-c.json', mutar(fx('ele-c.json'), d => d.pl.find(x => x.c === 'ele2026').e.push({ cd: '6300', t: '2', tp: '8', nm: '2º turno' })));
  await p.descobrir();
  assert.equal(trocas.length, 3);
  assert.deepEqual([trocas[2].tipo, trocas[2].eleicao, trocas[2].turno, trocas[2].anterior], ['fed', '6300', 2, '6257']);
  assert.equal(p.eleicoes.fed, '6300');
  await fim();
});

test('municípios sob demanda: só baixa os arquivos que mudaram', async () => {
  const { p, tse, fim } = await montar({ munLista: { sp: ['71072', '50008'] } });
  const MUN = c => caminho('6257', '0001', 'sp', c);
  tse.publicar(MUN('71072'), fx('presidente-sp-municipio.json')); tse.publicar(MUN('50008'), fx('presidente-sp-municipio.json'));
  const ev = []; p.on('atualizacao', e => { if (e.tipo === 'municipio') ev.push(e); });
  await p.municipios('presidente', 'sp');
  assert.deepEqual(ev.map(e => e.cod).sort(), ['50008', '71072']);
  ev.length = 0;
  await p.municipios('presidente', 'sp'); assert.equal(ev.length, 0);
  tse.publicar(MUN('50008'), novaGeracao(fx('presidente-sp-municipio.json'), 10));
  await p.municipios('presidente', 'sp');
  assert.deepEqual(ev.map(e => e.cod), ['50008']);
  await fim();
});

test('depois de observada, a UF atualiza os municípios sozinha quando o arquivo da UF muda', async () => {
  const { p, tse, eventos, fim } = await montar({ munLista: { sp: ['71072'] } });
  const MUN = caminho('6257', '0001', 'sp', '71072');
  tse.publicar(MUN, fx('presidente-sp-municipio.json'));
  await p.uma(); await p.municipios('presidente', 'sp');
  const mun = []; p.on('atualizacao', e => { if (e.tipo === 'municipio') mun.push(e); });
  tse.publicar(SP, novaGeracao(fx('presidente-br.json'))); tse.publicar(MUN, novaGeracao(fx('presidente-sp-municipio.json'), 77));
  await p.uma();
  assert.equal(mun.length, 1); assert.equal(mun[0].cod, '71072');
  await fim();
});

test('iniciar() roda o laço sozinho e pegamos a mudança sem chamar uma()', async () => {
  const { p, tse, eventos, fim } = await montar({ intervalo: 20 });
  p.parado = true;
  await p.iniciar();
  await ate(() => eventos.length >= 2);
  eventos.length = 0;
  tse.publicar(BR, novaGeracao(fx('presidente-br.json'), 321));
  await ate(() => eventos.length >= 1);
  assert.equal(eventos[0].escopo, 'br'); assert.equal(eventos[0].resumo.lista[0].votos, 56104503 + 321);
  await fim();
});

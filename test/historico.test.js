'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// historico.js é código de navegador: define window.HIST
global.window = {};
require('../historico.js');
const HIST = global.window.HIST;

const lista = (...v) => v.map((votos, i) => ({ sq: '1' + i, n: String(10 + i), nm: 'CAND ' + i, partido: 'P' + i, votos }));
const dados = (cargo = 'presidente', turno = 1) => ({ cargo, turno, ano: 2026, temMun: false, uf: {}, mun: {}, br: null, mapa: { SP: { '71072': '3550308' } } });
const ev = (extra = {}) => ({ tipo: 'escopo', cargo: 'presidente', escopo: 'sp', turno: 1, idg: '9', gerado: '05/10/2026 12:51:47', lista: lista(600, 300, 100), ...extra });

test('resumo calcula vencedor, porcentagem e margem', () => {
  const r = HIST.resumo(lista(600, 300, 100));
  assert.equal(r.total, 1000); assert.equal(r.pct, 60); assert.equal(r.margem, 30); assert.equal(r.difVotos, 300);
  assert.equal(r.venc.n, '10'); assert.equal(r.vice.n, '11');
  assert.equal(HIST.resumo([]), null); assert.equal(HIST.resumo(lista(0, 0)), null);
});

test('aplicarEvento: UF', () => {
  const D = dados();
  assert.equal(HIST.aplicarEvento(D, ev()), true);
  assert.equal(D.uf.SP.venc.votos, 600); assert.equal(D.uf.SP.idg, '9');
});

test('aplicarEvento: um evento mais novo substitui o anterior', () => {
  const D = dados();
  HIST.aplicarEvento(D, ev());
  HIST.aplicarEvento(D, ev({ idg: '10', lista: lista(700, 300) }));
  assert.equal(D.uf.SP.venc.votos, 700); assert.equal(D.uf.SP.idg, '10');
});

test('aplicarEvento: Brasil só vale para Presidente', () => {
  const D = dados();
  assert.equal(HIST.aplicarEvento(D, ev({ escopo: 'br' })), true); assert.equal(D.br.venc.votos, 600);
  const G = dados('governadores');
  assert.equal(HIST.aplicarEvento(G, ev({ escopo: 'br', cargo: 'governador' })), false);
  assert.equal(G.br, null);
});

test('aplicarEvento: município converte o código do TSE em código IBGE', () => {
  const D = dados();
  assert.equal(HIST.aplicarEvento(D, ev({ tipo: 'municipio', cod: '71072' })), true);
  assert.equal(D.mun['3550308'].venc.votos, 600); assert.equal(D.temMun, true);
  assert.equal(HIST.aplicarEvento(D, ev({ tipo: 'municipio', cod: '99999' })), false, 'município desconhecido é ignorado');
});

test('aplicarEvento ignora turno diferente, lista vazia e entradas inválidas', () => {
  const D = dados();
  assert.equal(HIST.aplicarEvento(D, ev({ turno: 2 })), false);
  assert.equal(HIST.aplicarEvento(D, ev({ lista: [] })), false);
  assert.equal(HIST.aplicarEvento(D, ev({ lista: lista(0, 0) })), false);
  assert.equal(HIST.aplicarEvento(null, ev()), false);
  assert.equal(HIST.aplicarEvento(D, null), false);
  assert.deepEqual(D.uf, {});
});

test('cores: partido conhecido tem cor fixa e desconhecido tem cor estável', () => {
  assert.equal(HIST.corPartido('PT'), HIST.corPartido('PT'));
  assert.equal(HIST.corPartido('XYZ'), HIST.corPartido('XYZ'));
  assert.match(HIST.corPartido('XYZ'), /^hsl\(/);
});

// ---- carregar: lê do Supabase (aqui, um Supabase falso que confere a chave e os filtros enviados) ----
const lerJson = rel => JSON.parse(fs.readFileSync(path.join(__dirname, '..', rel), 'utf8'));
const MAPA = lerJson('assets/mapa-mun.json');                               // referência TSE -> IBGE (o único arquivo local de dados)
const SP1 = '71072', SP2 = Object.keys(MAPA.SP).find(c => c !== SP1), MG1 = Object.keys(MAPA.MG)[0];   // códigos TSE reais
const cand = (sq, n, nm, partido, votos) => ({ sq, n, nm, partido, votos, st: '' });
const BANCO = {
  resultados: [
    { cargo: 'presidente', turno: 1, escopo: 'BR', eleitorado: 1000, lista: [cand('s13', '13', 'LULA', 'PT', 600), cand('s22', '22', 'FLAVIO', 'PL', 400), cand('s30', '30', 'ZEMA', 'NOVO', 50)] },
    { cargo: 'presidente', turno: 1, escopo: 'SP', eleitorado: 500, lista: [cand('s22', '22', 'FLAVIO', 'PL', 300), cand('s13', '13', 'LULA', 'PT', 200)] },
    { cargo: 'governador', turno: 1, escopo: 'SP', lista: [cand('g10', '10', 'TARCÍSIO', 'REPUBLICANOS', 70), cand('g13', '13', 'HADDAD', 'PT', 30)] },
    { cargo: 'governador', turno: 1, escopo: 'MG', lista: [cand('m10', '10', 'OUTRO NOME', 'MDB', 60), cand('m13', '13', 'FULANA', 'PT', 40)] }
  ],
  resultados_municipios: [
    { cargo: 'presidente', turno: 1, uf: 'SP', dados: { [SP1]: [['13', 70], ['22', 30], ['30', 5]], [SP2]: [['22', 9]] } },
    { cargo: 'governador', turno: 1, uf: 'SP', dados: { [SP1]: [['10', 7], ['13', 3]] } },
    { cargo: 'governador', turno: 1, uf: 'MG', dados: { [MG1]: [['10', 5], ['13', 9]] } }   // dado fora de ordem de propósito
  ]
};
// filtra como o PostgREST: ?ano=eq.2026&cargo=eq.x&turno=eq.1
function supabaseFalso() {
  const chamadas = [];
  global.window.SUPABASE = { url: 'https://projeto.supabase.co', key: 'sb_publishable_teste' };
  global.fetch = async (url, opt = {}) => {
    chamadas.push({ url, apikey: opt.headers && opt.headers.apikey });
    if (url.startsWith('assets/')) return { ok: true, json: async () => lerJson(url) };
    const u = new URL(url), tabela = u.pathname.split('/').pop();
    if (!BANCO[tabela]) return { ok: false, status: 404, json: async () => ({}) };
    let linhas = BANCO[tabela].slice();
    ['cargo', 'turno', 'escopo'].forEach(k => { const v = u.searchParams.get(k); if (v) linhas = linhas.filter(l => String(l[k]) === v.replace('eq.', '')); });
    return { ok: true, json: async () => JSON.parse(JSON.stringify(linhas)) };
  };
  return chamadas;
}
const ibge = (uf, cod) => MAPA[uf][('00000' + cod).slice(-5)];

test('carregar usa só a chave publicável e filtra por cargo e turno', async () => {
  const chamadas = supabaseFalso(); await HIST.carregar('presidente', 1);
  const banco = chamadas.filter(c => c.url.includes('supabase.co'));
  assert.ok(banco.length >= 2); banco.forEach(c => assert.equal(c.apikey, 'sb_publishable_teste'));
  assert.ok(banco.some(c => /resultados\?.*cargo=eq\.presidente.*turno=eq\.1/.test(c.url)));
  assert.ok(banco.some(c => /resultados_municipios\?/.test(c.url)));
  assert.ok(banco.every(c => /ano=eq\.2026/.test(c.url)), 'sempre a safra de 2026');
});

test('carregar monta Brasil, estados e municípios (código TSE -> IBGE)', async () => {
  supabaseFalso(); const D = await HIST.carregar('presidente', 1);
  assert.equal(D.br.venc.nm, 'LULA'); assert.equal(D.br.total, 1050);
  assert.equal(D.uf.SP.venc.nm, 'FLAVIO');
  const m = D.mun[ibge('SP', SP1)];
  assert.equal(m.venc.nm, 'LULA'); assert.equal(m.venc.votos, 70); assert.equal(m.venc.sq, 's13', 'a foto continua ligada ao candidato');
  assert.equal(m.lista.length, 3); assert.equal(m.total, 105);
  assert.equal(D.mun[ibge('SP', SP2)].venc.nm, 'FLAVIO');
  assert.equal(D.temMun, true); assert.equal(D.raw.tab, null, 'a tabela é descartada depois de expandir');
});

test('carregar Governador: o mesmo número é candidato diferente em cada UF', async () => {
  supabaseFalso(); const G = await HIST.carregar('governadores', 1);
  assert.equal(G.mun[ibge('SP', SP1)].venc.nm, 'TARCÍSIO'); assert.equal(G.mun[ibge('SP', SP1)].venc.partido, 'REPUBLICANOS');
  const mg = G.mun[ibge('MG', MG1)]; assert.equal(mg.venc.nm, 'FULANA'); assert.equal(mg.vice.nm, 'OUTRO NOME');
  assert.equal(G.br, null, 'governador não tem total do Brasil');
});

test('carregar cargo sem dados no banco (2º turno ainda não existe): vem vazio, sem erro', async () => {
  supabaseFalso(); const D = await HIST.carregar('presidente', 2);
  assert.equal(D.br, null); assert.deepEqual(D.uf, {}); assert.equal(D.temMun, false);
  assert.equal(HIST.aplicarEvento(D, { tipo: 'escopo', escopo: 'sp', turno: 2, idg: '1', gerado: 'x', lista: BANCO.resultados[1].lista }), true, 'o relay consegue preencher');
  assert.equal(D.uf.SP.venc.nm, 'FLAVIO');
});

test('carregar: erro do Supabase rejeita e não deixa a falha em cache (tenta de novo)', async () => {
  supabaseFalso(); const ok = global.fetch;
  global.fetch = async url => url.includes('supabase.co') ? { ok: false, status: 503, json: async () => ({}) } : ok(url);
  await assert.rejects(HIST.carregar('senado', 1), /Supabase 503/);
  global.fetch = ok; BANCO.resultados.push({ cargo: 'senador', turno: 1, escopo: 'SP', lista: [cand('x', '1', 'S', 'PT', 1)] });
  const D = await HIST.carregar('senado', 1); assert.equal(D.uf.SP.venc.nm, 'S');
});

test('sem supabase-config.js a carga falha com mensagem clara', async () => {
  supabaseFalso(); const cfg = global.window.SUPABASE; delete global.window.SUPABASE;
  await assert.rejects(HIST.carregar('deputados', 1), /supabase-config\.js/); global.window.SUPABASE = cfg;
});

test('expandir aceita lista que já é de objetos', () => {
  const raw = { tab: { '*': {} }, mun: { SP: { '1': [{ n: '13', nm: 'X', partido: 'PT', votos: 5, sq: '1' }] } } };
  HIST.expandir(raw);
  assert.equal(raw.mun.SP['1'][0].nm, 'X');
});

test('nenhum código do site aponta para arquivos de dados locais ou de 2022', () => {
  for (const f of ['app.js', 'historico.js', 'index.html']) {
    const txt = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.ok(!/data\/20\d\d|data\/exterior|data\.js|processar_2022/.test(txt), `${f} ainda referencia dados locais`);
  }
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'data')), 'a pasta data/ não existe mais');
});

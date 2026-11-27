'use strict';
// Integridade do banco REAL (usa a rede e a chave publicável, a mesma do navegador). Pula se não houver .env.
const test = require('node:test');
const assert = require('node:assert/strict');
const { carregarEnv, cliente } = require('../server/db');
carregarEnv();
const pular = !process.env.SUPABASE_URL || !process.env.SUPABASE_PUBLISHABLE_KEY ? 'sem .env' : false;
const db = () => cliente();   // publicável: é o que o navegador usa
const soma = (acc, lista) => lista.forEach(c => { acc[c.n] = (acc[c.n] || 0) + c.votos; });

test('Presidente: Brasil tem 12 candidatos e o eleitorado está preenchido', { skip: pular }, async () => {
  const { data, error } = await db().from('resultados').select('lista,eleitorado,secoes,idg').match({ ano: 2026, cargo: 'presidente', turno: 1, escopo: 'BR' }).single();
  assert.ok(!error, error && error.message);
  assert.equal(data.lista.length, 12); assert.ok(data.eleitorado > 150e6); assert.equal(data.secoes, 100); assert.ok(data.idg);
  assert.ok(data.lista[0].votos >= data.lista[1].votos);
});

test('Presidente: Brasil = soma dos estados + exterior, voto a voto', { skip: pular }, async () => {
  const { data } = await db().from('resultados').select('escopo,lista').match({ ano: 2026, cargo: 'presidente', turno: 1 });
  const br = data.find(r => r.escopo === 'BR'), ufs = {}; data.filter(r => r.escopo !== 'BR').forEach(r => soma(ufs, r.lista));
  assert.equal(data.length, 29, 'Brasil + exterior + 27 UFs');
  br.lista.forEach(c => assert.equal(ufs[c.n], c.votos, c.nm));
});

test('Presidente: soma dos municípios = total de cada UF', { skip: pular }, async () => {
  const [{ data: uf }, { data: mun }] = await Promise.all([
    db().from('resultados').select('escopo,lista').match({ ano: 2026, cargo: 'presidente', turno: 1 }),
    db().from('resultados_municipios').select('uf,dados').match({ ano: 2026, cargo: 'presidente', turno: 1 })]);
  assert.equal(mun.length, 27);
  let municipios = 0;
  mun.forEach(m => {
    const por = {}; Object.values(m.dados).forEach(par => par.forEach(([n, v]) => { por[n] = (por[n] || 0) + v; })); municipios += Object.keys(m.dados).length;
    uf.find(r => r.escopo === m.uf).lista.forEach(c => assert.equal(por[c.n] || 0, c.votos, `${m.uf} ${c.nm}`));
  });
  assert.equal(municipios, 5571);
});

test('a tabela de referência tem os 5.571 municípios', { skip: pular }, async () => {
  const { count } = await db().from('municipios').select('*', { count: 'exact', head: true });
  assert.equal(count, 5571);
});

test('Governador e Senador: 27 estados, cada um com seus candidatos', { skip: pular }, async () => {
  for (const cargo of ['governador', 'senador']) {
    const { data } = await db().from('resultados').select('escopo,lista').match({ ano: 2026, cargo, turno: 1 });
    assert.equal(data.length, 27, cargo); data.forEach(r => assert.ok(r.lista.length >= 2 && r.lista[0].votos >= r.lista[1].votos));
  }
});

test('Exterior: 186 cidades em 132 países, 917 mil eleitores', { skip: pular }, async () => {
  const { data } = await db().from('exterior_cidades').select('cc,eleitores,lat,lon').limit(1000);
  assert.equal(data.length, 186); assert.equal(new Set(data.map(c => c.cc)).size, 132);
  assert.ok(data.every(c => Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180));
  assert.equal(Math.round(data.reduce((t, c) => t + c.eleitores, 0) / 1000), 917);
});

test('o navegador não consegue escrever (RLS): inserir, alterar e apagar são recusados', { skip: pular }, async () => {
  const pub = db(), tentativa = await pub.from('resultados').insert({ ano: 1999, cargo: 'x', turno: 1, escopo: 'XX', lista: [] });
  assert.ok(tentativa.error, 'insert deveria falhar');
  const up = await pub.from('resultados').update({ idg: 'hack' }).eq('escopo', 'BR').select(); assert.equal((up.data || []).length, 0);
  const del = await pub.from('resultados').delete().eq('escopo', 'BR').select(); assert.equal((del.data || []).length, 0);
});

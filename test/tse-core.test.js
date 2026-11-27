'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../server/tse-core');
const { fx, mutar } = require('./fake-tse');

test('urlArquivo monta o caminho de cada tipo de arquivo', () => {
  const u = (...a) => core.urlArquivo('ele2026', ...a);
  assert.equal(u('6257', 'presidente', 'br'), 'https://resultados.tse.jus.br/oficial/ele2026/6257/dados/br/br-c0001-e006257-u.json');
  assert.equal(u('6257', 'presidente', 'zz'), 'https://resultados.tse.jus.br/oficial/ele2026/6257/dados/zz/zz-c0001-e006257-u.json');
  assert.equal(u('6259', 'governador', 'sp'), 'https://resultados.tse.jus.br/oficial/ele2026/6259/dados/sp/sp-c0003-e006259-u.json');
  assert.equal(u('6257', 'presidente', 'sp', '71072'), 'https://resultados.tse.jus.br/oficial/ele2026/6257/dados/sp/sp71072-c0001-e006257-u.json');
  assert.equal(u('6259', 'deputado-federal', 'ac'), 'https://resultados.tse.jus.br/oficial/ele2026/6259/dados/ac/ac-c0006-e006259-u.json');
  assert.throws(() => u('6259', 'prefeito', 'sp'), /cargo desconhecido/);
});

test('urlArquivo aceita outra base (servidor de teste)', () => {
  assert.match(core.urlArquivo('ele2026', '6257', 'presidente', 'br', null, 'http://x'), /^http:\/\/x\/ele2026\/6257\/dados\/br\//);
});

test('cargos: deputado distrital só no DF e estadual em todos menos DF', () => {
  assert.deepEqual(core.CARGOS['deputado-distrital'].escopos, ['df']);
  assert.ok(!core.CARGOS['deputado-estadual'].escopos.includes('df'));
  assert.equal(core.CARGOS.presidente.escopos.length, 29);   // br + zz + 27 UFs
});

test('num entende vírgula decimal', () => {
  assert.equal(core.num('47,03'), 47.03);
  assert.equal(core.num('100'), 100);
});

test('parseArquivo: Presidente, Brasil', () => {
  const r = core.parseArquivo(fx('presidente-br.json'));
  assert.equal(r.turno, 1);
  assert.equal(r.secoes, 100);
  assert.equal(r.eleitorado, 158745502);
  assert.equal(r.validos, 119300788);
  assert.equal(r.lista.length, 12);
  assert.equal(r.lista[0].nm, 'FLAVIO BOLSONARO');
  assert.equal(r.lista[0].votos, 56104503);
  assert.equal(r.lista[0].pct, 47.027772356);          // o campo vem como "47,027772356"
  assert.equal(r.lista[0].partido, 'PL');
  assert.match(r.lista[0].sq, /^\d{12}$/);
  assert.ok(r.idg && r.gerado.includes('/2026'));
});

test('parseArquivo ordena por votos, do maior para o menor', () => {
  const r = core.parseArquivo(fx('presidente-br.json'));
  for (let i = 1; i < r.lista.length; i++) assert.ok(r.lista[i - 1].votos >= r.lista[i].votos);
});

test('parseArquivo lê UTF-8 sem corromper acentos (os JSON de 2026 não são Latin-1)', () => {
  const r = core.parseArquivo(fx('governador-sp.json'));
  assert.ok(r.lista.some(c => c.nm === 'TARCÍSIO'), 'nome com acento: ' + r.lista.map(c => c.nm).join(', '));
  assert.ok(!r.lista.some(c => /Ã|Â|�/.test(c.nm)));
});

test('parseArquivo: município', () => {
  const r = core.parseArquivo(fx('presidente-sp-municipio.json'));
  assert.ok(r.lista.length >= 2); assert.ok(r.lista[0].votos > 0);
});

test('parseArquivo rejeita arquivo inválido ou sem cargos', () => {
  assert.throws(() => core.parseArquivo(Buffer.from('<html>429</html>')), SyntaxError);
  assert.throws(() => core.parseArquivo(Buffer.from('{"idg":"1"}')), /sem carg/);
});

test('descobrirEleicoes acha Presidente e estaduais de 2026', () => {
  const achados = core.descobrirEleicoes(fx('ele-c.json'), 'ele2026');
  const fed = achados.find(a => a.tipo === 'fed'), est = achados.find(a => a.tipo === 'est');
  assert.equal(fed.eleicao, '6257'); assert.equal(fed.turno, 1);
  assert.equal(est.eleicao, '6259');
  assert.equal(achados.filter(a => a.tipo).length, 2);    // a municipal (6261) não entra
});

test('eleicaoAtiva escolhe o maior turno: é assim que o 2º turno é detectado', () => {
  const idx = mutar(fx('ele-c.json'), d => {
    const p = d.pl.find(x => x.c === 'ele2026');
    p.e.push({ cd: '6300', t: '2', tp: '8', nm: 'Eleição Ordinária Federal - 2026 2º Turno' });
  });
  const ativo = core.eleicaoAtiva(core.descobrirEleicoes(idx, 'ele2026'));
  assert.equal(ativo.fed.eleicao, '6300'); assert.equal(ativo.fed.turno, 2);
  assert.equal(ativo.est.eleicao, '6259');
});

test('descobrirEleicoes ignora outros ciclos', () => {
  assert.deepEqual(core.descobrirEleicoes(fx('ele-c.json'), 'ele1999'), []);
});

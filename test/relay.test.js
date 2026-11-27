'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { criar } = require('../server/tse-relay');
const { fx, novaGeracao, subir, caminho, ate } = require('./fake-tse');

const BR = caminho('6257', '0001', 'br'), SP = caminho('6257', '0001', 'sp');

async function ambiente() {
  const tse = await subir();
  tse.publicar(BR, fx('presidente-br.json')); tse.publicar(SP, fx('presidente-br.json'));
  tse.publicar('/comum/config/ele-c.json', fx('ele-c.json'));
  const relay = criar({ poller_opt: { base: tse.url, eleicoes: { fed: '6257', est: '6259' }, cargos: ['presidente'], escoposPor: { presidente: ['br', 'sp'] }, maxRps: 500, intervalo: 25 } });
  await new Promise(r => relay.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${relay.address().port}`;
  return { tse, relay, url, fim: async () => { relay.fechar(); await tse.fechar(); } };
}
const get = (url, cab = {}) => new Promise((res, rej) => http.get(url, { headers: cab }, r => { let b = ''; r.on('data', c => b += c); r.on('end', () => res({ status: r.statusCode, corpo: b, cab: r.headers })); }).on('error', rej));

// cliente SSE mínimo: junta os eventos recebidos
function sse(url) {
  const eventos = []; let req, buf = '';
  const pronto = new Promise(res => {
    req = http.get(url + '/api/stream', r => {
      res(r);
      r.setEncoding('utf8');
      r.on('data', c => {
        buf += c; let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const bloco = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = /^event: (.+)$/m.exec(bloco), d = /^data: (.+)$/m.exec(bloco);
          if (ev && d) eventos.push({ evento: ev[1], dados: JSON.parse(d[1]) });
        }
      });
    });
  });
  return { eventos, pronto, fechar: () => req.destroy() };
}

test('GATILHO ponta a ponta: arquivo novo no TSE chega ao navegador por SSE', async () => {
  const { tse, relay, url, fim } = await ambiente();
  const cli = sse(url); await cli.pronto;
  relay.poller.iniciar();
  await ate(() => cli.eventos.filter(e => e.evento === 'atualizacao').length >= 2);       // carga inicial: br e sp
  cli.eventos.length = 0;

  const t0 = Date.now();
  tse.publicar(SP, novaGeracao(fx('presidente-br.json'), 2500));                          // o TSE publica um arquivo novo
  await ate(() => cli.eventos.some(e => e.dados.escopo === 'sp'));
  const ev = cli.eventos.find(e => e.dados.escopo === 'sp');
  assert.equal(ev.evento, 'atualizacao');
  assert.equal(ev.dados.cargo, 'presidente'); assert.equal(ev.dados.tipo, 'escopo');
  assert.equal(ev.dados.lista[0].votos, 56104503 + 2500);
  assert.ok(ev.dados.idg && ev.dados.gerado && ev.dados.secoes === 100);
  assert.ok(Date.now() - t0 < 1500, 'do arquivo novo ao navegador em menos de 1,5 s: ' + (Date.now() - t0) + ' ms');
  assert.ok(!cli.eventos.some(e => e.dados.escopo === 'br'), 'o escopo que não mudou não é reenviado');
  cli.fechar(); await fim();
});

test('2º turno: o navegador é avisado quando uma eleição nova entra no índice', async () => {
  const { tse, relay, url, fim } = await ambiente();
  tse.publicar('/comum/config/ele-c.json', fx('ele-c.json'));
  const cli = sse(url); await cli.pronto;
  relay.poller.eleicoes = {};                       // força descobrir
  await relay.poller.descobrir();
  await ate(() => cli.eventos.some(e => e.evento === 'eleicao'));
  assert.equal(cli.eventos.filter(e => e.evento === 'eleicao').length, 2);
  cli.fechar(); await fim();
});

test('/api/estado e /api/saude refletem o que foi coletado', async () => {
  const { relay, url, fim } = await ambiente();
  await relay.poller.iniciar();
  await ate(() => relay.poller.estado().cargos.presidente && relay.poller.estado().cargos.presidente.sp);
  const est = JSON.parse((await get(url + '/api/estado')).corpo);
  assert.equal(est.cargos.presidente.br.lista[0].votos, 56104503);
  const saude = JSON.parse((await get(url + '/api/saude')).corpo);
  assert.equal(saude.ok, true); assert.equal(saude.total429, 0); assert.ok(saude.atualizadoEm);
  assert.deepEqual(saude.eleicoes, { fed: '6257', est: '6259' });
  await fim();
});

test('serve o site mas não expõe o código do servidor, os testes nem as ferramentas', async () => {
  const { url, fim } = await ambiente();
  assert.equal((await get(url + '/index.html')).status, 200);
  assert.equal((await get(url + '/server/tse-core.js')).status, 404);
  assert.equal((await get(url + '/test/fixtures/ele-c.json')).status, 404);
  assert.equal((await get(url + '/tools/baixar_2026.py')).status, 404);
  assert.equal((await get(url + '/../package.json')).status, 404);
  await fim();
});

test('rota de UF com cargo ou sigla inválidos não chega ao coletor', async () => {
  const { url, fim } = await ambiente();
  assert.equal((await get(url + '/api/uf/prefeito/sp')).status, 404);
  assert.equal((await get(url + '/api/uf/presidente/xx')).status, 404);
  await fim();
});

test('/api/estado?cargos= devolve só os cargos pedidos (é o que a página usa ao conectar)', async () => {
  const { relay, url, fim } = await ambiente();
  await relay.poller.iniciar();
  await ate(() => relay.poller.estado().cargos.presidente && relay.poller.estado().cargos.presidente.sp);
  relay.poller.dados.governador = { sp: relay.poller.dados.presidente.sp };       // outro cargo qualquer em memória
  const so = JSON.parse((await get(url + '/api/estado?cargos=presidente')).corpo);
  assert.deepEqual(Object.keys(so.cargos), ['presidente']);
  const todos = JSON.parse((await get(url + '/api/estado')).corpo);
  assert.deepEqual(Object.keys(todos.cargos).sort(), ['governador', 'presidente']);
  await fim();
});

// resposta crua (com cabeçalhos), para conferir compressão e cache
const bruto = (url, cab = {}) => new Promise((res, rej) => http.get(url, { headers: cab }, r => { const p = []; r.on('data', c => p.push(c)); r.on('end', () => res({ status: r.statusCode, cab: r.headers, corpo: Buffer.concat(p) })); }).on('error', rej));

test('arquivos do site saem comprimidos (gzip) e iguais ao original', async () => {
  const { url, fim } = await ambiente();
  const zlib = require('zlib'), fs = require('fs'), path = require('path');
  const original = fs.readFileSync(path.join(__dirname, '..', 'assets', 'mun.js'));
  const gz = await bruto(url + '/assets/mun.js', { 'Accept-Encoding': 'gzip' });
  assert.equal(gz.status, 200); assert.equal(gz.cab['content-encoding'], 'gzip');
  assert.ok(gz.corpo.length < original.length / 3, `comprimido ${gz.corpo.length} < original ${original.length}/3`);
  assert.deepEqual(zlib.gunzipSync(gz.corpo), original);
  const puro = await bruto(url + '/assets/mun.js');            // sem Accept-Encoding: não comprime
  assert.equal(puro.cab['content-encoding'], undefined); assert.deepEqual(puro.corpo, original);
  await fim();
});

test('ETag: quem já tem o arquivo recebe 304 sem corpo; fotos ficam em cache por um dia', async () => {
  const { url, fim } = await ambiente();
  const a = await bruto(url + '/app.js', { 'Accept-Encoding': 'gzip' });
  assert.ok(a.cab.etag); assert.equal(a.cab['cache-control'], 'no-cache');
  const b = await bruto(url + '/app.js', { 'If-None-Match': a.cab.etag, 'Accept-Encoding': 'gzip' });
  assert.equal(b.status, 304); assert.equal(b.corpo.length, 0);
  const fs = require('fs'), path = require('path');
  const foto = fs.readdirSync(path.join(__dirname, '..', 'assets', 'fotos'))[0];
  const f = await bruto(url + '/assets/fotos/' + foto);
  assert.equal(f.status, 200); assert.match(f.cab['cache-control'], /max-age=86400/); assert.equal(f.cab['content-encoding'], undefined);
  await fim();
});

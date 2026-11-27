'use strict';
// Servidor que imita o TSE: ETag/304, 404 para arquivo ainda não publicado e bloqueio 429 sob demanda.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const fx = nome => fs.readFileSync(path.join(__dirname, 'fixtures', nome));
// cópia de um arquivo do TSE com alterações (novo idg, mais votos...)
function mutar(buf, fn) { const d = JSON.parse(buf.toString('utf8')); fn(d); return Buffer.from(JSON.stringify(d), 'utf8'); }
// mesmo arquivo em outra geração: idg novo e +votos para o primeiro candidato
function novaGeracao(buf, extra = 1000) {
  return mutar(buf, d => {
    d.idg = String(+d.idg + 1);
    const c = d.carg[0].agr[0].par[0].cand[0]; c.vap = String(+c.vap + extra);
  });
}

async function subir() {
  const arquivos = new Map();            // caminho -> { body, etag }
  const stats = { reqs: 0, h304: 0, h404: 0, h429: 0, porCaminho: {} };
  let bloqueios = 0;                     // próximas N requisições devolvem 429
  const srv = http.createServer((req, res) => {
    stats.reqs++; stats.porCaminho[req.url] = (stats.porCaminho[req.url] || 0) + 1;
    if (bloqueios > 0) { bloqueios--; stats.h429++; res.writeHead(429, { 'Content-Type': 'application/json' }); return res.end('<html>429</html>'); }
    const a = arquivos.get(req.url);
    if (!a) { stats.h404++; res.writeHead(404); return res.end('<Error><Code>NoSuchKey</Code></Error>'); }
    if (req.headers['if-none-match'] === a.etag) { stats.h304++; res.writeHead(304, { ETag: a.etag }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json', ETag: a.etag, 'Cache-Control': 'max-age=50' }); res.end(a.body);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${srv.address().port}`, stats,
    publicar(p, body) { arquivos.set(p, { body, etag: '"' + crypto.createHash('md5').update(body).digest('hex') + '"' }); },
    remover(p) { arquivos.delete(p); },
    bloquear(n) { bloqueios = n; },
    fechar: () => new Promise(r => { srv.closeAllConnections && srv.closeAllConnections(); srv.close(r); })
  };
}

const caminho = (eleicao, cargo, escopo, mun) => `/ele2026/${eleicao}/dados/${escopo}/${mun ? escopo + mun : escopo}-c${cargo}-e00${eleicao}-u.json`;
const espera = ms => new Promise(r => setTimeout(r, ms));
// espera uma condição ficar verdadeira (ou estoura)
async function ate(cond, ms = 3000) { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('tempo esgotado'); await espera(10); } }

module.exports = { fx, mutar, novaGeracao, subir, caminho, espera, ate };

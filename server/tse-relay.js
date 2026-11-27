'use strict';
// Relay de resultados do TSE + servidor do site.
//   node server/tse-relay.js              -> http://localhost:8787  (site e API na mesma origem)
//   GET /api/saude                        -> estado do coletor (último ciclo, 429, eleições)
//   GET /api/estado                       -> retrato atual de todos os cargos
//   GET /api/uf/<cargo>/<uf>              -> municípios de uma UF (sob demanda, passa a ser acompanhada)
//   GET /api/stream                       -> SSE: eventos "atualizacao" (a cada arquivo novo) e "eleicao" (turno novo)
// O TSE bloqueia CORS (403 com Origin), por isso o navegador não lê direto: ele fala com este relay.
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Poller } = require('./poller');
const core = require('./tse-core');

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.md': 'text/markdown; charset=utf-8' };

// ---------- arquivos do site: gzip em memória + ETag/304 ----------
// Os JSON de 2026 têm até 6,5 MB; comprimidos ficam ~10x menores. A primeira requisição comprime (sem travar o servidor),
// as seguintes saem do cache; quem já tem o arquivo recebe 304 sem corpo.
const COMPRIMIVEL = new Set(['.html', '.js', '.css', '.json', '.svg', '.md']);
const cacheArq = new Map();            // caminho -> { mtime, etag, raw, gz }
function servirArquivo(arq, req, res) {
  fs.stat(arq, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end(); }
    const ext = path.extname(arq);
    const cab = {
      'Content-Type': TIPOS[ext] || 'application/octet-stream', Vary: 'Accept-Encoding',
      // fotos e fontes não mudam (o nome é o id do candidato): o navegador guarda por um dia; o resto revalida por ETag
      'Cache-Control': /\.(jpeg|woff2)$/.test(ext) ? 'public, max-age=86400' : 'no-cache'
    };
    const etag = `W/"${st.size}-${Math.round(st.mtimeMs)}"`;
    cab.ETag = etag;
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, cab); return res.end(); }
    const querGz = COMPRIMIVEL.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    const quente = cacheArq.get(arq);
    const enviar = e => {
      if (querGz) { cab['Content-Encoding'] = 'gzip'; cab['Content-Length'] = e.gz.length; res.writeHead(200, cab); res.end(e.gz); }
      else { cab['Content-Length'] = e.raw.length; res.writeHead(200, cab); res.end(e.raw); }
    };
    if (quente && quente.etag === etag && (quente.gz || !querGz)) return enviar(quente);
    fs.readFile(arq, (e2, raw) => {
      if (e2) { res.writeHead(404); return res.end(); }
      const ent = { etag, raw, gz: null };
      if (!querGz) { cacheArq.set(arq, ent); return enviar(ent); }
      zlib.gzip(raw, { level: 6 }, (e3, gz) => {              // assíncrono: não bloqueia as outras requisições
        if (e3) { res.writeHead(500); return res.end(); }
        ent.gz = gz; cacheArq.set(arq, ent); enviar(ent);
      });
    });
  });
}

function criar(opt = {}) {
  const raiz = opt.raiz || path.resolve(__dirname, '..');
  const poller = opt.poller || new Poller(opt.poller_opt || {});
  const clientes = new Set();
  const enviar = (evento, dados) => { const msg = `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`; clientes.forEach(c => c.write(msg)); };

  // cada arquivo novo vira um evento para quem está com a página aberta
  poller.on('atualizacao', ev => enviar('atualizacao', {
    tipo: ev.tipo, cargo: ev.cargo, escopo: ev.escopo, cod: ev.cod || null, turno: ev.turno, detectadoEm: ev.detectadoEm,
    idg: ev.resumo.idg, gerado: ev.resumo.gerado, secoes: ev.resumo.secoes, eleitorado: ev.resumo.eleitorado, lista: ev.resumo.lista
  }));
  poller.on('eleicao', ev => enviar('eleicao', ev));
  poller.on('pausa', ev => enviar('pausa', { ms: ev.ms }));

  const json = (res, cod, obj) => { res.writeHead(cod, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    if (p === '/api/saude') return json(res, 200, { ok: true, atualizadoEm: poller.atualizadoEm, ultimoErro: poller.ultimoErro, total429: poller.total429, eleicoes: poller.eleicoes, turnos: poller.turnos, clientes: clientes.size, banco: server.persistencia ? server.persistencia.estado() : null });
    if (p === '/api/estado') {
      const est = poller.estado(), pedidos = (url.searchParams.get('cargos') || '').split(',').filter(Boolean);
      if (pedidos.length) est.cargos = Object.fromEntries(Object.entries(est.cargos).filter(([c]) => pedidos.includes(c)));   // só os cargos pedidos
      return json(res, 200, est);
    }
    const m = /^\/api\/uf\/([a-z-]+)\/([a-z]{2})$/.exec(p);
    if (m && core.CARGOS[m[1]] && core.UFS.includes(m[2])) {
      poller.municipios(m[1], m[2]).then(() => {
        const mun = {}, base = poller.mun[m[1]] || {};
        Object.keys(base).forEach(k => { if (k.startsWith(m[2])) mun[k] = base[k]; });
        json(res, 200, { uf: (poller.dados[m[1]] || {})[m[2]] || null, mun });
      }, e => json(res, 502, { erro: e.message }));
      return;
    }
    if (p === '/api/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
      res.write('retry: 2000\n\n'); clientes.add(res);
      const bat = setInterval(() => res.write(': batimento\n\n'), 20000);
      req.on('close', () => { clearInterval(bat); clientes.delete(res); });
      return;
    }
    // arquivos do site (data/, assets/, index.html...)
    let rel; try { rel = decodeURIComponent(p); } catch (e) { res.writeHead(404); return res.end(); }
    if (rel.endsWith('/')) rel += 'index.html';
    const arq = path.normalize(path.join(raiz, rel));
    // só o que é do site: lista permitida (nada de server/, test/, tools/, package.json...), conferida no caminho
    // já resolvido, para que "..%2f" não escape de assets/
    const dentro = path.relative(raiz, arq).split(path.sep).join('/');
    const permitido = /^(index\.html$|styles\.css$|app\.js$|historico\.js$|supabase-config\.js$|assets\/)/.test(dentro);
    if (!permitido) { res.writeHead(404); return res.end(); }
    servirArquivo(arq, req, res);
  });
  server.poller = poller; server.clientes = clientes;
  server.fechar = () => { poller.parar(); clientes.forEach(c => c.end()); server.close(); };
  return server;
}

module.exports = { criar };

if (require.main === module) {
  const porta = +process.env.PORT || 8787;
  const s = criar({ poller_opt: { maxRps: +process.env.MAX_RPS || 10, intervalo: +process.env.POLL_MS || 5000 } });
  s.poller.on('ciclo', c => console.log(`[${new Date().toISOString()}] ciclo ${c.ms} ms · arquivos novos: ${c.novos} · falhas: ${c.falhas}`));
  s.poller.on('eleicao', e => console.log(`eleição ${e.tipo}: ${e.eleicao} (${e.turno}º turno)`));
  s.poller.on('pausa', p => console.error(`429 do TSE: pausando ${p.ms / 1000}s`));
  // com a chave secreta no .env, cada arquivo novo do TSE também é gravado no Supabase (o site lê de lá)
  try {
    const { cliente } = require('./db'); const { criarPersistencia } = require('./persistencia');
    require('./db').carregarEnv();
    if (process.env.SUPABASE_SECRET_KEY) {
      s.persistencia = criarPersistencia({ db: cliente({ secreto: true }), poller: s.poller, log: m => console.error(m) });
      console.log('gravando no Supabase: ' + process.env.SUPABASE_URL);
    } else console.log('sem SUPABASE_SECRET_KEY: não grava no banco');
  } catch (e) { console.error('persistência desligada:', e.message); }
  s.listen(porta, () => console.log('relay e site em http://localhost:' + porta));
  s.poller.iniciar().catch(e => console.error('falha ao iniciar:', e.message));
}

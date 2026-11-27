'use strict';
// A chave SECRETA do Supabase nunca pode chegar ao navegador: nem em arquivo do site, nem servida pelo relay.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { criar } = require('../server/tse-relay');

const RAIZ = path.join(__dirname, '..');
const segredos = () => {
  const env = fs.existsSync(path.join(RAIZ, '.env')) ? fs.readFileSync(path.join(RAIZ, '.env'), 'utf8') : '';
  return env.split(/\r?\n/).filter(l => /SECRET|JWKS_URL=/.test(l) === false ? false : /SECRET/.test(l)).map(l => l.split('=').slice(1).join('=').trim()).filter(Boolean);
};
const get = u => new Promise((res, rej) => http.get(u, r => { let b = ''; r.on('data', c => b += c); r.on('end', () => res({ status: r.statusCode, corpo: b })); }).on('error', rej));

test('nenhum arquivo do site contém a chave secreta nem o prefixo sb_secret_', () => {
  const site = ['index.html', 'styles.css', 'app.js', 'historico.js', 'data.js', 'supabase-config.js'].filter(f => fs.existsSync(path.join(RAIZ, f)));
  for (const f of site) {
    const txt = fs.readFileSync(path.join(RAIZ, f), 'utf8');
    assert.ok(!/sb_secret_/.test(txt), `${f} contém "sb_secret_"`);
    for (const s of segredos()) assert.ok(!txt.includes(s), `${f} contém a chave secreta`);
  }
});

test('supabase-config.js tem só a URL e a chave publicável', () => {
  const txt = fs.readFileSync(path.join(RAIZ, 'supabase-config.js'), 'utf8');
  assert.match(txt, /sb_publishable_/); assert.match(txt, /supabase\.co/); assert.ok(!/secret/i.test(txt.replace(/\/\/.*$/gm, '')));
});

test('o relay não serve .env, package.json nem node_modules, mas serve o supabase-config.js', async () => {
  const s = criar({ poller_opt: {} }); await new Promise(r => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  for (const p of ['/.env', '/.env.example', '/package.json', '/node_modules/@supabase/supabase-js/package.json', '/supabase/migrations/20261008000000_init.sql', '/server/db.js', '/tools/supabase-carregar.js'])
    assert.equal((await get(url + p)).status, 404, p);
  // barras codificadas não podem escapar da pasta permitida, e uma URL malformada não pode derrubar o servidor
  for (const p of ['/assets/..%2f.env', '/assets/..%5c.env', '/assets/..%2fserver%2fdb.js', '/assets/..%2f..%2fpackage.json', '/%E0%A4%A'])
    assert.equal((await get(url + p)).status, 404, p);
  const cfg = await get(url + '/supabase-config.js');
  assert.equal(cfg.status, 200); assert.ok(!/sb_secret_/.test(cfg.corpo));
  s.fechar();
});

test('.env está no .gitignore', () => {
  assert.match(fs.readFileSync(path.join(RAIZ, '.gitignore'), 'utf8'), /^\.env$/m);
});

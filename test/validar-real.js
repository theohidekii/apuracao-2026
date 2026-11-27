'use strict';
// Validação contra o TSE real: compara o que o relay leu agora com o que foi baixado antes por outro caminho
// (tools/baixar_2026.py -> tools/dados-2026/*.json). Pressupõe `npm run relay` rodando em localhost:8787.
//   node test/validar-real.js
const fs = require('fs');
const path = require('path');
const http = require('http');

const BASE = process.env.RELAY || 'http://localhost:8787';
const get = u => new Promise((res, rej) => http.get(u, r => { let b = ''; r.on('data', c => b += c); r.on('end', () => res({ status: r.statusCode, corpo: b })); }).on('error', rej));
const estatico = c => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'tools', 'dados-2026', c + '-t1.json'), 'utf8'));

const falhas = [], ok = []; let checks = 0;
function igual(rotulo, a, b) { checks++; if (JSON.stringify(a) === JSON.stringify(b)) ok.push(rotulo); else falhas.push(`${rotulo}: relay=${JSON.stringify(a)} estatico=${JSON.stringify(b)}`); }

// compara duas listas de candidatos: mesma ordem, mesmo número, mesmos votos, mesmo nome
const chave = l => l.map(x => [x.n, x.votos, x.nm, x.partido, x.sq]);

(async () => {
  const saude = JSON.parse((await get(BASE + '/api/saude')).corpo);
  console.log('saúde:', JSON.stringify(saude));
  const est = JSON.parse((await get(BASE + '/api/estado')).corpo).cargos;
  const mapaCargo = { presidente: 'presidente', governador: 'governador', senador: 'senador', 'deputado-federal': 'deputado-federal', 'deputado-estadual': 'deputado-estadual', 'deputado-distrital': 'deputado-distrital' };

  for (const cargo of Object.keys(mapaCargo)) {
    const rel = est[cargo]; if (!rel) { falhas.push(cargo + ': o relay não tem dados'); continue; }
    const st = estatico(mapaCargo[cargo]);
    let n = 0;
    for (const [esc, r] of Object.entries(rel)) {
      const alvo = esc === 'br' ? st.brasil : st.uf[esc.toUpperCase()];
      if (!alvo) { falhas.push(`${cargo}/${esc}: sem equivalente estático`); continue; }
      igual(`${cargo}/${esc} candidatos`, chave(r.lista), chave(alvo)); n++;
      igual(`${cargo}/${esc} 1º colocado`, [r.lista[0].nm, r.lista[0].votos], [alvo[0].nm, alvo[0].votos]);
    }
    console.log(`${cargo}: ${n} escopos comparados`);
  }

  // municípios sob demanda (marca a UF como observada)
  for (const uf of ['ac', 'rr']) {
    const t0 = Date.now();
    const r = JSON.parse((await get(`${BASE}/api/uf/presidente/${uf}`)).corpo);
    const st = estatico('presidente').mun[uf.toUpperCase()];
    const chaves = Object.keys(r.mun);
    let dif = 0;
    for (const k of chaves) { const cod = String(parseInt(k.slice(2), 10)); if (JSON.stringify(chave(r.mun[k].lista)) !== JSON.stringify(chave(st[cod]))) dif++; }
    igual(`municípios ${uf.toUpperCase()}: quantidade`, chaves.length, Object.keys(st).length);
    igual(`municípios ${uf.toUpperCase()}: divergências`, dif, 0);
    console.log(`${uf.toUpperCase()}: ${chaves.length} municípios em ${Date.now() - t0} ms`);
  }

  console.log(`\n${checks} verificações: ${ok.length} iguais, ${falhas.length} divergentes`);
  falhas.slice(0, 15).forEach(f => console.log(' ✖', f));
  process.exit(falhas.length ? 1 : 0);
})().catch(e => { console.error('erro:', e.message); process.exit(2); });

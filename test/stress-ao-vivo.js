'use strict';
// Teste de carga do ao vivo: um "TSE" falso com Presidente, Governador e Senador de todos os estados (dados reais de 2026)
// republica muitos arquivos de uma vez, rodada após rodada. O site (servido por este mesmo processo) deve se manter fluido.
//   node test/stress-ao-vivo.js                       -> http://localhost:8788
//   ESTADOS=20 RODADAS=30 PASSO_MS=1500 node test/stress-ao-vivo.js
// Ao final imprime a latência de detecção do servidor e os bytes enviados por SSE (também em ../stress-resultado.json).
const fs = require('fs');
const path = require('path');
const { criar } = require('../server/tse-relay');
const { subir, caminho } = require('./fake-tse');

const ESTADOS = +process.env.ESTADOS || 20;          // quantos estados mudam em cada rodada, por cargo
const RODADAS = +process.env.RODADAS || 30;
const PASSO = +process.env.PASSO_MS || 1500;
const PORTA = +process.env.PORT || 8788;
const MUN = (process.env.MUN || '').toLowerCase();       // ex.: MUN=sp -> o estado também republica TODOS os municípios (quem está olhando esse estado)
const UFS = 'ac al ap am ba ce df es go ma mt ms mg pa pb pr pe pi rj rn rs ro rr sc sp se to'.split(' ');
const ler = c => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'tools', 'dados-2026', c + '-t1.json'), 'utf8'));

// monta um arquivo "-u.json" do TSE a partir de uma lista de candidatos
function arquivo(idg, lista) {
  const tot = lista.reduce((t, c) => t + c.votos, 0), agora = new Date();
  return Buffer.from(JSON.stringify({
    ele: '6257', t: '1', idg: String(idg), dg: '05/10/2026', hg: agora.toTimeString().slice(0, 8), s: { ts: '1000', pstn: '100,00' },
    e: { te: String(Math.round(tot * 1.3)), c: String(tot) }, v: { vv: String(tot), vb: '0', vn: '0' },
    carg: [{ agr: [{ par: lista.map(c => ({ sg: c.partido, cand: [{ sqcand: c.sq, n: c.n, nmu: c.nm, vap: String(c.votos), pvapn: String(tot ? c.votos / tot * 100 : 0).replace('.', ','), st: c.st || '' }] })) }] }]
  }), 'utf8');
}

(async () => {
  const tse = await subir();
  const dados = { presidente: ler('presidente'), governador: ler('governador'), senador: ler('senador') };
  const COD = { presidente: ['6257', '0001'], governador: ['6259', '0003'], senador: ['6259', '0005'] };
  const estado = {};                                   // cargo -> escopo -> lista corrente
  const publica = (cargo, esc, idg) => { tse.publicar(caminho(COD[cargo][0], COD[cargo][1], esc), arquivo(idg, estado[cargo][esc])); };
  let idg = 1000, total = 0;
  Object.keys(dados).forEach(cargo => {
    estado[cargo] = {};
    UFS.forEach(u => { estado[cargo][u] = dados[cargo].uf[u.toUpperCase()].map(c => ({ ...c })); publica(cargo, u, idg++); total++; });
  });
  estado.presidente.br = dados.presidente.brasil.map(c => ({ ...c })); publica('presidente', 'br', idg++);
  const munEstado = {};                                   // cod TSE -> lista corrente (só do estado MUN, só Presidente)
  if (MUN) {
    const tab = dados.presidente.tab['*'], mm = dados.presidente.mun[MUN.toUpperCase()];
    Object.keys(mm).forEach(cod => { munEstado[cod.padStart(5, '0')] = mm[cod].map(([n, v]) => ({ sq: tab[n][2], n, nm: tab[n][0], partido: tab[n][1], votos: v })); });
    Object.keys(munEstado).forEach(cod => tse.publicar(caminho('6257', '0001', MUN, cod), arquivo(idg++, munEstado[cod])));
    console.log(`municípios de ${MUN.toUpperCase()}: ${Object.keys(munEstado).length} arquivos extras por rodada`);
  }
  tse.publicar('/comum/config/ele-c.json', fs.readFileSync(path.join(__dirname, 'fixtures', 'ele-c.json')));

  const relay = criar({ poller_opt: { base: tse.url, eleicoes: { fed: '6257', est: '6259' }, cargos: Object.keys(COD), escoposPor: { presidente: ['br', ...UFS] }, maxRps: 600, concorrencia: 8, intervalo: 250, munLista: MUN ? { [MUN]: Object.keys(munEstado) } : {} } });
  const publicado = new Map(), lat = [], porRodada = {}; let eventos = 0, bytes = 0;
  relay.poller.on('atualizacao', e => {
    eventos++; bytes += JSON.stringify(e.resumo.lista).length + 200;
    const t = publicado.get(e.cargo + '/' + e.escopo + '/' + e.resumo.idg); if (t) lat.push(e.detectadoEm - t);
  });
  await new Promise(r => relay.listen(PORTA, r));
  console.log(`stress em http://localhost:${PORTA}  (${ESTADOS} estados x 3 cargos por rodada, ${RODADAS} rodadas, a cada ${PASSO} ms)`);
  await relay.poller.iniciar();
  await new Promise(r => setTimeout(r, 4000));                       // deixa a carga inicial passar
  console.log('carga inicial feita; abra a página e comece a medir. Rodadas começam em 10 s.');
  await new Promise(r => setTimeout(r, 10000));

  for (let rodada = 1; rodada <= RODADAS; rodada++) {
    const t0 = Date.now(); let n = 0;
    for (const cargo of Object.keys(COD)) {
      let sorteio = UFS.slice().sort(() => Math.random() - .5).slice(0, ESTADOS);
      if (MUN && cargo === 'presidente' && !sorteio.includes(MUN)) sorteio[0] = MUN;       // o estado em observação muda em toda rodada
      for (const u of sorteio) {
        const l = estado[cargo][u];
        l.forEach((c, i) => { c.votos += Math.round(Math.random() * 4000 * (i === 0 ? 1.4 : 1)); });   // todo mundo recebe votos
        l.sort((a, b) => b.votos - a.votos);
        if (MUN && cargo === 'presidente' && u === MUN) {       // municípios primeiro, depois o arquivo do estado (que é o gatilho)
          Object.keys(munEstado).forEach(cod => { munEstado[cod].forEach(c => { c.votos += Math.round(Math.random() * 300); }); munEstado[cod].sort((a, b) => b.votos - a.votos); idg++; tse.publicar(caminho('6257', '0001', MUN, cod), arquivo(idg, munEstado[cod])); n++; });
        }
        idg++; publicado.set(`${cargo}/${u}/${idg}`, Date.now()); publica(cargo, u, idg); n++;
      }
    }
    // o Brasil sobe de forma visível na tela: Lula ganha 1 milhão por rodada
    const br = estado.presidente.br; br.find(c => c.n === '13').votos += 1000000; br.sort((a, b) => b.votos - a.votos);
    idg++; publicado.set(`presidente/br/${idg}`, Date.now()); publica('presidente', 'br', idg); n++;
    console.log(`rodada ${rodada}/${RODADAS}: ${n} arquivos novos publicados (Lula no Brasil: ${br.find(c => c.n === '13').votos})`);
    await new Promise(r => setTimeout(r, Math.max(0, PASSO - (Date.now() - t0))));
  }
  await new Promise(r => setTimeout(r, 3000));
  lat.sort((a, b) => a - b); const p = q => lat[Math.min(lat.length - 1, Math.floor(lat.length * q))];
  const res = { rodadas: RODADAS, arquivosPublicados: RODADAS * (ESTADOS * 3 + 1 + Object.keys(munEstado).length), eventosDetectados: eventos, latenciaDeteccaoMs: { min: lat[0], mediana: p(.5), p95: p(.95), max: lat[lat.length - 1] }, bytesSSEporCliente: bytes, kbPorRodada: Math.round(bytes / RODADAS / 1024), clientesLigados: relay.clientes.size, erros429: relay.poller.total429, ultimoErro: relay.poller.ultimoErro };
  console.log('RESULTADO', JSON.stringify(res));
  fs.writeFileSync(path.join(__dirname, '..', '..', 'stress-resultado.json'), JSON.stringify(res, null, 1));
  relay.fechar(); await tse.fechar(); process.exit(0);
})();

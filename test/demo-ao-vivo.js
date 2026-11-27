'use strict';
// Demonstração do gatilho: um "TSE" falso republica o arquivo do Brasil de tempos em tempos
// e o site (servido por este mesmo relay) se atualiza sozinho.
//   node test/demo-ao-vivo.js     -> abra http://localhost:8788
// A cada rodada o PT ganha votos; depois de algumas, Lula passa Flávio e a manchete muda.
const { criar } = require('../server/tse-relay');
const { fx, novaGeracao, subir, caminho } = require('./fake-tse');

(async () => {
  const tse = await subir();
  let arq = fx('presidente-br.json');
  const BR = caminho('6257', '0001', 'br');
  const SP = caminho('6257', '0001', 'sp');
  tse.publicar(BR, arq); tse.publicar(SP, arq);
  tse.publicar('/comum/config/ele-c.json', fx('ele-c.json'));

  const relay = criar({ poller_opt: { base: tse.url, eleicoes: { fed: '6257', est: '6259' }, cargos: ['presidente'], escoposPor: { presidente: ['br', 'sp'] }, maxRps: 50, intervalo: 1000 } });
  relay.poller.on('atualizacao', e => console.log(`[${new Date().toLocaleTimeString()}] arquivo novo detectado: ${e.cargo}/${e.escopo} idg ${e.resumo.idg} · ${e.resumo.lista[0].nm} ${e.resumo.lista[0].votos}`));
  relay.listen(+process.env.PORT || 8788, () => console.log('demo em http://localhost:' + (+process.env.PORT || 8788)));
  relay.poller.iniciar();

  const passo = +process.env.PASSO_MS || 6000;
  let n = 0;
  setInterval(() => {
    n++;
    // dá votos ao 2º colocado (Lula): o arquivo novo só aparece no TSE falso, o relay descobre sozinho
    arq = Buffer.from(JSON.stringify((() => {
      const d = JSON.parse(arq.toString('utf8')); d.idg = String(+d.idg + 1);
      d.carg[0].agr.forEach(a => a.par.forEach(p => p.cand.forEach(c => { if (c.n === '13') c.vap = String(+c.vap + 900000); })));
      return d;
    })()), 'utf8');
    tse.publicar(BR, arq); tse.publicar(SP, arq);            // (no demo o SP recebe os números do Brasil)
    console.log(`[${new Date().toLocaleTimeString()}] "TSE" publicou arquivo novo (rodada ${n})`);
  }, passo);
})();

'use strict';
// Núcleo de leitura dos arquivos públicos do TSE: montagem de URLs e interpretação do JSON.
// Sem rede e sem estado, para ser testável isoladamente.

const BASE = 'https://resultados.tse.jus.br/oficial';
const UFS = 'ac al ap am ba ce df es go ma mt ms mg pa pb pr pe pi rj rn rs ro rr sc sp se to'.split(' ');

// cargos acompanhados: eleição = 'fed' (Presidente) ou 'est' (estaduais); cod = código do cargo no nome do arquivo;
// escopos = onde o arquivo existe; cada = frequência relativa de consulta (1 = todo ciclo)
const CARGOS = {
  presidente:         { eleicao: 'fed', cod: '0001', escopos: ['br', 'zz', ...UFS], cada: 1 },
  governador:         { eleicao: 'est', cod: '0003', escopos: UFS, cada: 1 },
  senador:            { eleicao: 'est', cod: '0005', escopos: UFS, cada: 2 },
  'deputado-federal': { eleicao: 'est', cod: '0006', escopos: UFS, cada: 4 },
  'deputado-estadual': { eleicao: 'est', cod: '0007', escopos: UFS.filter(u => u !== 'df'), cada: 4 },
  'deputado-distrital': { eleicao: 'est', cod: '0008', escopos: ['df'], cada: 4 }
};

const num = v => parseFloat(String(v).replace(',', '.'));   // o TSE usa vírgula decimal ("47,03")

// https://.../ele2026/6257/dados/sp/sp71072-c0001-e006257-u.json
function urlArquivo(ciclo, eleicao, cargo, escopo, municipio, base = BASE) {
  const c = CARGOS[cargo]; if (!c) throw new Error('cargo desconhecido: ' + cargo);
  const nome = municipio ? escopo + municipio : escopo;
  const pasta = escopo === 'br' || escopo === 'zz' ? escopo : escopo;
  return `${base}/${ciclo}/${eleicao}/dados/${pasta}/${nome}-c${c.cod}-e${String(eleicao).padStart(6, '0')}-u.json`;
}

// Interpreta um arquivo "-u.json" e devolve só o que o gráfico usa.
// Os JSON de 2026 vêm em UTF-8 (os CSVs de dados abertos é que são Latin-1).
function parseArquivo(buf) {
  const txt = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf);
  const d = JSON.parse(txt);
  if (!d || !Array.isArray(d.carg) || !d.carg[0]) throw new Error('arquivo sem carg');
  const lista = [];
  for (const a of d.carg[0].agr || []) for (const p of a.par || []) for (const c of p.cand || []) {
    lista.push({ sq: c.sqcand, n: c.n, nm: c.nmu, partido: p.sg, votos: parseInt(c.vap, 10) || 0, pct: num(c.pvapn), st: c.st || '' });
  }
  lista.sort((x, y) => y.votos - x.votos);
  return {
    idg: d.idg, gerado: `${d.dg} ${d.hg}`, turno: parseInt(d.t, 10) || 1,
    secoes: num(d.s.pstn), secoesTotal: parseInt(d.s.ts, 10),
    eleitorado: parseInt(d.e.te, 10), comparecimento: parseInt(d.e.c, 10),
    validos: parseInt(d.v.vv, 10), brancos: parseInt(d.v.vb, 10), nulos: parseInt(d.v.vn, 10),
    lista
  };
}

// Do índice mestre (ele-c.json) tira os códigos das eleições de um ciclo e os turnos disponíveis.
// Quando o 2º turno for publicado, aparece uma entrada nova (t = "2") e o relay passa a acompanhá-la.
function descobrirEleicoes(indice, ciclo = 'ele2026') {
  const idx = Buffer.isBuffer(indice) ? JSON.parse(indice.toString('utf8')) : typeof indice === 'string' ? JSON.parse(indice) : indice;
  const pleitos = (idx.pl || []).filter(p => p.c === ciclo);
  const achados = [];
  for (const p of pleitos) for (const e of p.e || []) {
    // tp 8 = federal (Presidente) · tp 1 = estadual (Governador, Senado, Deputados)
    const tipo = e.tp === '8' ? 'fed' : e.tp === '1' ? 'est' : null;
    if (tipo) achados.push({ ciclo, pleito: p.cd, eleicao: e.cd, turno: parseInt(e.t, 10), tipo, nome: e.nm });
  }
  return achados;
}

// Eleição ativa de cada tipo: o maior turno publicado
function eleicaoAtiva(achados) {
  const por = {};
  for (const a of achados) if (!por[a.tipo] || a.turno > por[a.tipo].turno) por[a.tipo] = a;
  return por;
}

module.exports = { BASE, UFS, CARGOS, num, urlArquivo, parseArquivo, descobrirEleicoes, eleicaoAtiva };

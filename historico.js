// Camada de dados do histórico (eleições de 2022): carga dos JSON, cores por partido e cálculos de resultado.
(function () {
  'use strict';

  var BG = [32, 30, 27];   // cor de fundo dos estados (#201e1b), usada para clarear/escurecer
  var PARTIDOS = {
    'PT': '#F23B3B', 'PL': '#4A6CF0', 'MDB': '#2FB36B', 'PDT': '#F5923E', 'UNIÃO': '#33B8F2', 'PSD': '#8BD14F',
    'PP': '#3FC1B0', 'REPUBLICANOS': '#5B8FD6', 'PSB': '#F7C600', 'PSDB': '#6FA8F5', 'PODE': '#B07CF0', 'NOVO': '#FF7A1A',
    'PSOL': '#E0489F', 'PC do B': '#D6273F', 'PV': '#4CB85A', 'REDE': '#2FC9A2', 'SOLIDARIEDADE': '#F2A33A',
    'AVANTE': '#04B5C4', 'PATRIOTA': '#A5CC3F', 'PTB': '#8A8A86', 'DC': '#C9953A', 'PCO': '#E7787A', 'PSTU': '#F59AA0',
    'UP': '#B9B8B4', 'PCB': '#C25A68', 'AGIR': '#9A89D6', 'PMB': '#D9B332', 'PRTB': '#8E6AD8', 'MOBILIZA': '#E39A18',
    'CIDADANIA': '#D067A0', 'PMN': '#E39A18', 'PROS': '#D0407A', 'PRD': '#62B4C4', 'MISSÃO': '#E6BC10', 'DEMOCRATA': '#8DE0B8'
  };
  var cache = {}, prontos = {};

  function hex(h) { var n = parseInt(h.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; }
  function corPartido(p) {
    if (PARTIDOS[p]) return PARTIDOS[p];
    var h = 0; for (var i = 0; i < p.length; i++) h = (h * 31 + p.charCodeAt(i)) % 360;
    return 'hsl(' + h + ',55%,58%)';
  }
  // mistura a cor do partido com o fundo: t=1 cor cheia, t=0 fundo
  var mixMemo = {};
  function mix(cor, t) {
    var k = cor + '|' + t.toFixed(2); if (mixMemo[k]) return mixMemo[k];
    var c = cor.charAt(0) === '#' ? hex(cor) : hslRgb(cor);
    return mixMemo[k] = 'rgb(' + c.map(function (v, i) { return Math.round(BG[i] + (v - BG[i]) * t); }).join(',') + ')';
  }
  function hslRgb(s) {
    var m = /hsl\((\d+),(\d+)%,(\d+)%/.exec(s), h = +m[1] / 360, sa = +m[2] / 100, l = +m[3] / 100;
    var q = l < .5 ? l * (1 + sa) : l + sa - l * sa, p = 2 * l - q;
    function f(t) { t = (t + 1) % 1; return Math.round(255 * (t < 1 / 6 ? p + (q - p) * 6 * t : t < .5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p)); }
    return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
  }
  // cor de texto legível sobre a cor do partido
  function sobre(cor) {
    var c = cor.charAt(0) === '#' ? hex(cor) : hslRgb(cor);
    return (c[0] * .299 + c[1] * .587 + c[2] * .114) > 150 ? '#0F0E0D' : '#FAFAF9';
  }
  // "JAIR BOLSONARO" -> "Jair Bolsonaro"
  var MIN = { DA: 1, DE: 1, DO: 1, DAS: 1, DOS: 1, E: 1 };
  function bonito(nm) {
    return nm.toLowerCase().split(' ').map(function (w, i) { return i && MIN[w.toUpperCase()] ? w : w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
  }

  // resultado de uma lista de candidatos (ordenada por votos)
  function resumo(lista) {
    if (!lista || !lista.length) return null;
    var tot = 0; lista.forEach(function (c) { tot += c.votos; });
    if (!tot) return null;
    var a = lista[0], b = lista[1];
    return { lista: lista, total: tot, venc: a, pct: a.votos / tot * 100, vice: b || null, margem: b ? (a.votos - b.votos) / tot * 100 : 100, difVotos: b ? a.votos - b.votos : a.votos };
  }
  // nível 0..3 pela vantagem em pontos (até 10 · 25 · 45 · mais)
  function nivel(m) { return m < 10 ? 0 : m < 25 ? 1 : m < 45 ? 2 : 3; }
  var NIVEL_T = [.34, .56, .78, 1];

  var ARQ = { presidente: 'presidente', governadores: 'governador', senado: 'senador', deputados: 'deputado-federal' };

  function json(url) { return cache[url] || (cache[url] = fetch(url).then(function (r) { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); })); }

  // ---------- Supabase: o navegador só LÊ (chave publicável, protegida por RLS) ----------
  var ANO = 2026;
  function sb(caminho) {
    var c = window.SUPABASE;
    if (!c) return Promise.reject(new Error('supabase-config.js não foi carregado'));
    return fetch(c.url + '/rest/v1/' + caminho, { headers: { apikey: c.key } }).then(function (r) {
      if (!r.ok) throw new Error('Supabase ' + r.status + ' em ' + caminho.split('?')[0]);
      return r.json();
    });
  }
  var COM_MUN = { presidente: 1, governador: 1, senador: 1 };

  // junta as linhas do banco no formato que o resto do código já usa (brasil/uf/mun + tabela de candidatos)
  function montarRaw(cargoDb, turno, linhas, muns) {
    var raw = { cargo: cargoDb, turno: turno, brasil: [], uf: {} };
    linhas.forEach(function (l) { if (l.escopo === 'BR') raw.brasil = l.lista; else raw.uf[l.escopo] = l.lista; });
    if (muns && muns.length) {
      raw.mun = {}; raw.tab = {};
      muns.forEach(function (m) { raw.mun[m.uf] = m.dados; });
      var tab = function (lista) { var t = {}; lista.forEach(function (c) { t[c.n] = [c.nm, c.partido, c.sq || '']; }); return t; };
      if (cargoDb === 'presidente') raw.tab['*'] = tab(raw.brasil);
      else Object.keys(raw.uf).forEach(function (u) { raw.tab[u] = tab(raw.uf[u]); });
    }
    return raw;
  }

  // carrega cargo+turno do Supabase e devolve { raw, uf: {UF: resumo}, br: resumo, mun: {ibge: resumo}, temMun }
  function carregar(cargo, turno) {
    var chave = cargo + turno;
    if (cache[chave]) return cache[chave];
    var cdb = ARQ[cargo], filtro = 'ano=eq.' + ANO + '&cargo=eq.' + cdb + '&turno=eq.' + turno;
    return cache[chave] = Promise.all([
      sb('resultados?select=escopo,lista&' + filtro),
      COM_MUN[cdb] ? sb('resultados_municipios?select=uf,dados&' + filtro) : Promise.resolve([]),
      json('assets/mapa-mun.json')                       // referência: código TSE -> código IBGE (não é dado de eleição)
    ]).then(function (r) {
      var raw = montarRaw(cdb, turno, r[0], r[1]), mapa = r[2];
      if (raw.tab && raw.mun) expandir(raw);
      var D = { raw: raw, cargo: cargo, turno: turno, ano: ANO, mapa: mapa, uf: {}, mun: {}, temMun: !!raw.mun };
      Object.keys(raw.uf).forEach(function (u) { D.uf[u] = resumo(raw.uf[u]); });
      D.br = cargo === 'presidente' ? resumo(raw.brasil) : null;
      if (raw.mun) Object.keys(raw.mun).forEach(function (u) {
        var m = mapa[u]; if (!m) return;
        Object.keys(raw.mun[u]).forEach(function (cod) {
          var ibge = m[('00000' + cod).slice(-5)]; if (ibge) D.mun[ibge] = resumo(raw.mun[u][cod]);
        });
      });
      prontos[chave] = D;
      return D;
    }, function (e) { delete cache[chave]; throw e; });
  }

  // Os municípios vêm como pares [número, votos] mais uma tabela de candidatos (tools/enxugar.py); aqui voltam a ser objetos.
  function expandir(raw) {
    var tab = raw.tab;
    Object.keys(raw.mun).forEach(function (uf) {
      var t = tab[uf] || tab['*'] || {}, geral = tab['*'] || {}, mm = raw.mun[uf];
      Object.keys(mm).forEach(function (cod) {
        mm[cod] = mm[cod].map(function (p) {
          if (!Array.isArray(p)) return p;                       // já é objeto (arquivo antigo)
          var c = t[p[0]] || geral[p[0]] || [p[0], '', ''];
          return { sq: c[2], n: p[0], nm: c[0], partido: c[1], votos: p[1] };
        }).sort(function (x, y) { return y.votos - x.votos; });          // a ordem por votos não depende de como o dado foi gravado
      });
    });
    raw.tab = null;
  }

  // conjunto de dados já carregado (ou null): o relay só aplica eventos no que está em memória
  function obter(cargo, turno) { return prontos[cargo + turno] || null; }

  var CARGO_APP = { presidente: 'presidente', governador: 'governadores', senador: 'senado', 'deputado-federal': 'deputados' };

  // Aplica no lugar um evento do relay ({tipo, escopo, cod, turno, lista, idg, gerado}). Devolve true se algo mudou.
  function aplicarEvento(D, ev) {
    if (!D || !ev || !ev.lista || !ev.lista.length || D.turno !== ev.turno) return false;
    var r = resumo(ev.lista.map(function (x) { return { sq: x.sq, n: x.n, nm: x.nm, partido: x.partido, votos: x.votos, st: x.st }; }));
    if (!r) return false;
    r.idg = ev.idg; r.gerado = ev.gerado;
    var esc = String(ev.escopo).toUpperCase();
    if (ev.tipo === 'municipio') {
      var m = D.mapa && D.mapa[esc], ibge = m && m[('00000' + ev.cod).slice(-5)];
      if (!ibge) return false;
      D.mun[ibge] = r; D.temMun = true; return true;
    }
    if (esc === 'BR') { if (D.cargo !== 'presidente') return false; D.br = r; return true; }
    D.uf[esc] = r; return true;
  }

  window.HIST = { sb: sb, montarRaw: montarRaw, expandir: expandir, resumo: resumo, obter: obter, aplicarEvento: aplicarEvento, CARGO_APP: CARGO_APP, carregar: carregar, corPartido: corPartido, mix: mix, sobre: sobre, bonito: bonito, nivel: nivel, NIVEL_T: NIVEL_T, ELEICAO: { 1: '4 de outubro de 2026', 2: '25 de outubro de 2026' } };
})();

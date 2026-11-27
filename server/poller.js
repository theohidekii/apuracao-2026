'use strict';
// Consulta os arquivos do TSE e avisa (evento) quando algum muda.
// O gatilho é duplo: ETag/If-None-Match (304 = nada novo) e o `idg` do próprio arquivo (id de cada geração).
const { EventEmitter } = require('events');
const core = require('./tse-core');

class Poller extends EventEmitter {
  constructor(opt = {}) {
    super();
    this.fetch = opt.fetch || globalThis.fetch;
    this.base = opt.base || core.BASE;
    this.ciclo = opt.ciclo || 'ele2026';
    this.cargos = opt.cargos || Object.keys(core.CARGOS);
    this.eleicoes = opt.eleicoes || {};            // { fed: '6257', est: '6259' } (se vazio, descobre pelo índice)
    this.turnos = {};
    this.maxRps = opt.maxRps || 10;                // o TSE (Akamai) devolve 429 acima disso por muito tempo
    this.recuoInicial = opt.recuoInicial || 30000;
    this.recuoMax = opt.recuoMax || 300000;
    this.intervalo = opt.intervalo != null ? opt.intervalo : 5000;
    this.concorrencia = opt.concorrencia || 4;
    this.escoposPor = opt.escoposPor || null;       // restringe escopos por cargo (usado nos testes)
    this.log = opt.log || (() => {});
    this.cache = new Map();                        // url -> { etag, idg }
    this.dados = {};                               // cargo -> escopo -> resumo
    this.mun = {};                                 // cargo -> uf+cod -> resumo
    this.munLista = opt.munLista || {};            // uf -> [códigos TSE]
    this.observadas = new Set();                   // "cargo:uf" com município acompanhado
    this.proxima = 0; this.pausaAte = 0; this.recuo = this.recuoInicial;
    this.n = 0; this.parado = true; this.atualizadoEm = null; this.ultimoErro = null; this.total429 = 0;
  }

  // ---------- limitador e consulta condicional ----------
  async espaco() {
    const agora = Date.now(), t = Math.max(agora, this.proxima, this.pausaAte);
    this.proxima = t + 1000 / this.maxRps;
    if (t > agora) await new Promise(r => setTimeout(r, t - agora));
  }

  // consulta sem cache condicional (índice e config), mas com o mesmo limitador e o mesmo recuo em 429
  async buscar(url) {
    await this.espaco();
    const r = await this.fetch(url, { headers: { 'Accept-Encoding': 'gzip' } });
    if (r.status === 429) { this.registra429(url); const e = new Error('429'); e.codigo = 429; throw e; }
    this.recuo = this.recuoInicial;
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.codigo = r.status; throw e; }
    return Buffer.from(await r.arrayBuffer());
  }
  registra429(url) {
    this.total429++; this.pausaAte = Date.now() + this.recuo;
    this.emit('pausa', { ms: this.recuo, url }); this.recuo = Math.min(this.recuo * 2, this.recuoMax);
  }

  async condicional(url) {
    await this.espaco();
    const antigo = this.cache.get(url);
    const cab = { 'Accept-Encoding': 'gzip' }; if (antigo && antigo.etag) cab['If-None-Match'] = antigo.etag;
    const r = await this.fetch(url, { headers: cab });
    if (r.status === 429) { this.registra429(url); const e = new Error('429'); e.codigo = 429; throw e; }
    this.recuo = this.recuoInicial;
    if (r.status === 304) return { mudou: false };
    if (r.status === 404) return { mudou: false, ausente: true };   // ainda não publicado
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.codigo = r.status; throw e; }
    const buf = Buffer.from(await r.arrayBuffer());
    const resumo = core.parseArquivo(buf);
    if (antigo && antigo.idg === resumo.idg) { antigo.etag = r.headers.get('etag') || antigo.etag; return { mudou: false }; }
    this.cache.set(url, { etag: r.headers.get('etag'), idg: resumo.idg });
    return { mudou: true, resumo };
  }

  // ---------- descoberta de eleições (novo turno = novo código) ----------
  async descobrir() {
    const buf = await this.buscar(`${this.base}/comum/config/ele-c.json`);
    const ativo = core.eleicaoAtiva(core.descobrirEleicoes(buf.toString('utf8'), this.ciclo));
    for (const tipo of Object.keys(ativo)) {
      const a = ativo[tipo];
      if (this.eleicoes[tipo] !== a.eleicao) {
        const era = this.eleicoes[tipo]; this.eleicoes[tipo] = a.eleicao; this.turnos[tipo] = a.turno;
        this.emit('eleicao', { tipo, eleicao: a.eleicao, turno: a.turno, anterior: era || null, nome: a.nome });
      }
    }
  }

  async carregarMunicipios() {
    const el = this.eleicoes.fed; if (!el) return;
    const j = JSON.parse((await this.buscar(`${this.base}/${this.ciclo}/${el}/config/mun-e${String(el).padStart(6, '0')}-cm.json`)).toString('utf8'));
    j.abr.forEach(a => { if (a.cd !== 'br' && a.cd !== 'zz') this.munLista[a.cd] = a.mu.map(m => m.cd); });
  }

  // ---------- ciclos ----------
  alvos() {
    const out = [];
    for (const cargo of this.cargos) {
      const c = core.CARGOS[cargo]; if (!c || this.n % c.cada !== 0) continue;
      const el = this.eleicoes[c.eleicao]; if (!el) continue;
      for (const esc of (this.escoposPor && this.escoposPor[cargo]) || c.escopos) out.push({ cargo, escopo: esc, eleicao: el, url: core.urlArquivo(this.ciclo, el, cargo, esc, null, this.base) });
    }
    return out;
  }

  async pool(itens, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(this.concorrencia, itens.length) }, async () => {
      while (i < itens.length) { if (this.parado) return; await fn(itens[i++]); }
    }));
  }

  async uma() {
    const t0 = Date.now(); let novos = 0, falhas = 0;
    if (this.n % 12 === 0) { try { await this.descobrir(); } catch (e) { if (e.codigo !== 429) this.ultimoErro = 'índice: ' + e.message; } }
    await this.pool(this.alvos(), async a => {
      if (this.pausaAte > Date.now()) return;      // em recuo: não insiste
      try {
        const r = await this.condicional(a.url);
        if (r.mudou) {
          (this.dados[a.cargo] = this.dados[a.cargo] || {})[a.escopo] = r.resumo; novos++;
          this.emit('atualizacao', { tipo: 'escopo', cargo: a.cargo, escopo: a.escopo, turno: r.resumo.turno, resumo: r.resumo, detectadoEm: Date.now() });
          if (this.observadas.has(a.cargo + ':' + a.escopo)) await this.municipios(a.cargo, a.escopo);
        }
      } catch (e) { falhas++; if (e.codigo !== 429) this.ultimoErro = `${a.cargo}/${a.escopo}: ${e.message}`; }
    });
    this.n++; this.atualizadoEm = new Date().toISOString();
    this.emit('ciclo', { ms: Date.now() - t0, novos, falhas, n: this.n });
    return { novos, falhas };
  }

  // municípios de uma UF (sob demanda): só baixa os que mudaram
  async municipios(cargo, uf) {
    const c = core.CARGOS[cargo], el = this.eleicoes[c.eleicao];
    this.observadas.add(cargo + ':' + uf);
    await this.pool(this.munLista[uf] || [], async cod => {
      if (this.pausaAte > Date.now()) return;
      try {
        const r = await this.condicional(core.urlArquivo(this.ciclo, el, cargo, uf, cod, this.base));
        if (r.mudou) {
          (this.mun[cargo] = this.mun[cargo] || {})[uf + cod] = r.resumo;
          this.emit('atualizacao', { tipo: 'municipio', cargo, escopo: uf, cod, turno: r.resumo.turno, resumo: r.resumo, detectadoEm: Date.now() });
        }
      } catch (e) { /* tenta no próximo ciclo */ }
    });
  }

  async iniciar() {
    this.parado = false;
    if (!Object.keys(this.eleicoes).length) await this.descobrir();
    try { await this.carregarMunicipios(); } catch (e) { this.ultimoErro = 'config: ' + e.message; }
    const laco = async () => {
      while (!this.parado) {
        try { await this.uma(); } catch (e) { this.ultimoErro = e.message; }
        await new Promise(r => { this.timer = setTimeout(r, this.intervalo); });
      }
    };
    this.laco = laco();
  }
  parar() { this.parado = true; clearTimeout(this.timer); }

  estado() {
    return { atualizadoEm: this.atualizadoEm, eleicoes: this.eleicoes, turnos: this.turnos, ultimoErro: this.ultimoErro, total429: this.total429, cargos: this.dados };
  }
}

module.exports = { Poller };

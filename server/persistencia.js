'use strict';
// Grava no Supabase o que o poller detecta: cada arquivo novo do TSE vira uma linha em `resultados`
// (e, para município, atualiza a linha da UF em `resultados_municipios`). Usa a chave SECRETA (só no servidor).
// As gravações são agrupadas (várias por vez) e repetidas no ciclo seguinte se falharem; o banco nunca fica com dado pela metade
// porque cada linha é um upsert completo.
const ANO = 2026;

const linhaLista = l => l.map(c => ({ sq: c.sq, n: c.n, nm: c.nm, partido: c.partido, votos: c.votos, st: c.st || '' }));

function criarPersistencia({ db, poller, intervalo = 800, log = () => {} }) {
  const fila = new Map();            // resultados: 'cargo|turno|ESCOPO' -> linha
  const munFila = new Map();         // resultados_municipios: 'cargo|turno|UF' -> { dados }
  const munBase = new Map();         // 'cargo|turno|UF' -> dados já gravados (para mesclar sem apagar os outros municípios)
  const carregando = new Map();
  let timer = null, gravando = false, total = 0, erros = 0, ultimoErro = null;

  async function baseMun(chave, cargo, turno, uf) {
    if (munBase.has(chave)) return munBase.get(chave);
    if (!carregando.has(chave)) carregando.set(chave, (async () => {
      const { data, error } = await db.from('resultados_municipios').select('dados').match({ ano: ANO, cargo, turno, uf }).maybeSingle();
      if (error) throw new Error(error.message);
      munBase.set(chave, (data && data.dados) || {}); carregando.delete(chave);
      return munBase.get(chave);
    })());
    return carregando.get(chave);
  }

  const aoAtualizar = async ev => {
    const r = ev.resumo, escopo = String(ev.escopo).toUpperCase();
    try {
      if (ev.tipo === 'municipio') {
        const chave = `${ev.cargo}|${ev.turno}|${escopo}`, dados = await baseMun(chave, ev.cargo, ev.turno, escopo);
        dados[String(parseInt(ev.cod, 10))] = r.lista.filter(c => c.votos > 0).map(c => [c.n, c.votos]);
        munFila.set(chave, { ano: ANO, cargo: ev.cargo, turno: ev.turno, uf: escopo, dados, atualizado_em: new Date().toISOString() });
      } else {
        fila.set(`${ev.cargo}|${ev.turno}|${escopo}`, {
          ano: ANO, cargo: ev.cargo, turno: ev.turno, escopo, idg: r.idg, gerado: r.gerado, secoes: r.secoes, eleitorado: r.eleitorado,
          lista: linhaLista(r.lista), atualizado_em: new Date().toISOString()
        });
      }
    } catch (e) { erros++; ultimoErro = e.message; log('persistência: ' + e.message); }
    agenda();
  };

  function agenda() { if (!timer) timer = setTimeout(() => { timer = null; flush().catch(() => {}); }, intervalo); }

  // envia o que está na fila; o que falhar volta para a fila
  async function flush() {
    if (gravando) { agenda(); return; }
    gravando = true;
    try {
      const rows = [...fila.entries()]; rows.forEach(([k]) => fila.delete(k));
      if (rows.length) {
        const { error } = await db.from('resultados').upsert(rows.map(([, v]) => v), { onConflict: 'ano,cargo,turno,escopo' });
        if (error) { erros++; ultimoErro = error.message; rows.forEach(([k, v]) => { if (!fila.has(k)) fila.set(k, v); }); log('persistência: ' + error.message); agenda(); }
        else total += rows.length;
      }
      const muns = [...munFila.entries()]; muns.forEach(([k]) => munFila.delete(k));
      for (const [k, v] of muns) {
        const { error } = await db.from('resultados_municipios').upsert(v, { onConflict: 'ano,cargo,turno,uf' });
        if (error) { erros++; ultimoErro = error.message; if (!munFila.has(k)) munFila.set(k, v); log('persistência: ' + error.message); agenda(); }
        else total++;
      }
    } finally { gravando = false; }
  }

  poller.on('atualizacao', aoAtualizar);
  return {
    flush, estado: () => ({ pendentes: fila.size + munFila.size, gravadas: total, erros, ultimoErro }),
    parar() { poller.off('atualizacao', aoAtualizar); clearTimeout(timer); timer = null; }
  };
}

module.exports = { criarPersistencia };

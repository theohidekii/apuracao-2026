'use strict';
// Carrega os dados de 2026 (tools/dados-2026 + assets/mapa-mun.json) no Supabase e confere o resultado.
//   npm run db:carregar            carrega (upsert: pode repetir sem duplicar) e confere
//   npm run db:carregar -- --seco  só mostra o que seria enviado, sem escrever
// Pressupõe o esquema criado (supabase/migrations/20261008000000_init.sql rodado no SQL Editor).
const fs = require('fs');
const assert = require('assert');
const path = require('path');
const { RAIZ, cliente, tabelaExiste, TABELAS } = require('../server/db');

const SECO = process.argv.includes('--seco');
// o jsonb do Postgres não preserva a ordem das chaves dos objetos: compara o conteúdo, não o texto
const igual = (a, b) => { try { assert.deepStrictEqual(a, b); return true; } catch (e) { return false; } };
const lerJson = rel => JSON.parse(fs.readFileSync(path.join(RAIZ, rel), 'utf8'));
const CARGOS = ['presidente', 'governador', 'senador', 'deputado-federal', 'deputado-estadual', 'deputado-distrital'];
const COM_MUNICIPIOS = ['presidente', 'governador', 'senador'];

function linhas() {
  const out = { candidatos: [], resultados: [], resultados_municipios: [], exterior_cidades: [], municipios: [] };

  const cand = lerJson('tools/dados-2026/candidatos.json');
  Object.keys(cand).forEach(cargo => cand[cargo].forEach(c => out.candidatos.push({
    sq: c.sq, cargo, uf: c.uf, numero: c.n, nome_urna: c.nm, nome: c.nome, partido: c.partido, situacao: c.situacao, genero: c.genero
  })));

  const lista = l => l.map(c => ({ sq: c.sq, n: c.n, nm: c.nm, partido: c.partido, votos: c.votos, st: c.st || '' }));
  CARGOS.forEach(cargo => {
    const d = lerJson(`tools/dados-2026/${cargo}-t1.json`);
    if (d.brasil && d.brasil.length) out.resultados.push({ ano: 2026, cargo, turno: 1, escopo: 'BR', gerado: d.gerado || null, secoes: null, lista: lista(d.brasil) });
    Object.keys(d.uf).forEach(uf => out.resultados.push({ ano: 2026, cargo, turno: 1, escopo: uf, gerado: d.gerado || null, secoes: d.secoes && d.secoes[uf] != null ? d.secoes[uf] : null, lista: lista(d.uf[uf]) }));
    if (COM_MUNICIPIOS.includes(cargo)) {
      if (!d.tab) throw new Error(`${cargo}-t1.json não está compactado: rode python -I tools/enxugar.py`);
      Object.keys(d.mun).forEach(uf => out.resultados_municipios.push({ ano: 2026, cargo, turno: 1, uf, dados: d.mun[uf] }));
    }
  });

  lerJson('tools/dados-2026/exterior.json').forEach(c => out.exterior_cidades.push({
    cod: c.cod, nome: c.nome, pais: c.pais, cc: c.cc, lat: c.lat, lon: c.lon, eleitores: c.eleitores, secoes: c.secoes, total: c.tot26, lista: c.lista
  }));

  const mapa = lerJson('assets/mapa-mun.json');
  Object.keys(mapa).forEach(uf => Object.keys(mapa[uf]).forEach(cod => out.municipios.push({ uf, cod_tse: cod, cod_ibge: mapa[uf][cod] })));
  return out;
}

const CHAVES = { candidatos: 'sq', resultados: 'ano,cargo,turno,escopo', resultados_municipios: 'ano,cargo,turno,uf', exterior_cidades: 'cod', municipios: 'uf,cod_tse' };

// envia em lotes limitados por quantidade e por tamanho (as linhas de município são grandes)
async function enviar(db, tabela, rows) {
  const MAX_LINHAS = 500, MAX_BYTES = 1.5 * 1024 * 1024; let lote = [], bytes = 0, enviados = 0;
  const descarrega = async () => {
    if (!lote.length) return;
    const { error } = await db.from(tabela).upsert(lote, { onConflict: CHAVES[tabela] });
    if (error) throw new Error(`${tabela}: ${error.message}`);
    enviados += lote.length; lote = []; bytes = 0;
  };
  for (const r of rows) {
    const t = JSON.stringify(r).length;
    if (lote.length >= MAX_LINHAS || bytes + t > MAX_BYTES) await descarrega();
    lote.push(r); bytes += t;
  }
  await descarrega();
  return enviados;
}

async function contar(db, tabela) {
  const { count, error } = await db.from(tabela).select('*', { count: 'exact', head: true });
  if (error) throw new Error(`${tabela}: ${error.message}`);
  return count;
}

(async () => {
  const rows = linhas();
  console.log('a enviar:', Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.length])));
  if (SECO) { console.log('(modo seco: nada foi escrito)'); return; }

  const db = cliente({ secreto: true });
  const faltam = [];
  for (const t of TABELAS) if (!(await tabelaExiste(db, t))) faltam.push(t);
  if (faltam.length) {
    console.error(`\n✖ Faltam tabelas no Supabase: ${faltam.join(', ')}\n  Rode o arquivo supabase/migrations/20261008000000_init.sql no SQL Editor do projeto (uma vez) e repita este comando.`);
    process.exit(2);
  }

  for (const t of TABELAS) {
    const t0 = Date.now(); const n = await enviar(db, t, rows[t]);
    console.log(`  ${t.padEnd(22)} ${String(n).padStart(6)} linhas enviadas em ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }

  // conferência: contagem no banco = contagem local, e amostras idênticas
  let ruim = 0;
  console.log('\nconferência:');
  for (const t of TABELAS) {
    const no = await contar(db, t), local = rows[t].length, ok = no === local;
    if (!ok) ruim++; console.log(`  ${ok ? '✔' : '✖'} ${t.padEnd(22)} banco ${no} | local ${local}`);
  }
  const br = rows.resultados.find(r => r.cargo === 'presidente' && r.escopo === 'BR');
  const { data: lido, error } = await db.from('resultados').select('lista').match({ ano: 2026, cargo: 'presidente', turno: 1, escopo: 'BR' }).single();
  const amostra = !error && igual(lido.lista, br.lista);
  if (!amostra) ruim++; console.log(`  ${amostra ? '✔' : '✖'} Presidente/Brasil lido de volta é idêntico ao enviado${error ? ' (' + error.message + ')' : ''}`);
  const sp = rows.resultados_municipios.find(r => r.cargo === 'presidente' && r.uf === 'SP');
  const { data: m2, error: e2 } = await db.from('resultados_municipios').select('dados').match({ ano: 2026, cargo: 'presidente', turno: 1, uf: 'SP' }).single();
  const amostra2 = !e2 && igual(m2.dados, sp.dados);
  if (!amostra2) ruim++; console.log(`  ${amostra2 ? '✔' : '✖'} Presidente/SP (${Object.keys(sp.dados).length} municípios) lido de volta é idêntico ao enviado${e2 ? ' (' + e2.message + ')' : ''}`);
  console.log(ruim ? `\n✖ ${ruim} divergência(s)` : '\n✔ banco confere com os arquivos locais');
  process.exit(ruim ? 1 : 0);
})().catch(e => { console.error('erro:', e.message); process.exit(1); });

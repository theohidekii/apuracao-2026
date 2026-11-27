'use strict';
// Verifica o Supabase: conexão, tabelas, contagens e a segurança (o navegador só pode LER; nada de escrever).
//   npm run db:verificar
const { cliente, tabelaExiste, TABELAS } = require('../server/db');

(async () => {
  const sec = cliente({ secreto: true }), pub = cliente();
  let ruim = 0; const ok = (b, msg) => { if (!b) ruim++; console.log(`  ${b ? '✔' : '✖'} ${msg}`); };

  console.log('tabelas (chave secreta):');
  const existentes = [];
  for (const t of TABELAS) {
    const e = await tabelaExiste(sec, t); ok(e, t); if (e) existentes.push(t);
  }
  if (existentes.length < TABELAS.length) {
    console.log('\n✖ rode supabase/migrations/20261008000000_init.sql no SQL Editor do Supabase e repita.'); process.exit(2);
  }

  console.log('\nlinhas por tabela:');
  for (const t of TABELAS) { const { count } = await sec.from(t).select('*', { count: 'exact', head: true }); console.log(`  ${t.padEnd(22)} ${count}`); }

  console.log('\nsegurança (chave publicável, a mesma do navegador):');
  const { data, error } = await pub.from('resultados').select('escopo').limit(1);
  ok(!error && data.length === 1, 'consegue LER resultados' + (error ? ' — ' + error.message : ''));
  for (const [t, linha] of [['resultados', { ano: 1999, cargo: 'x', turno: 1, escopo: 'XX', lista: [] }], ['candidatos', { sq: 'x', cargo: 'x', uf: 'x', numero: '0', nome_urna: 'x' }], ['municipios', { uf: 'XX', cod_tse: '0', cod_ibge: '0' }]]) {
    const r = await pub.from(t).insert(linha);
    ok(!!r.error, `NÃO consegue inserir em ${t}` + (r.error ? '' : ' — ATENÇÃO: escrita aberta!'));
  }
  const up = await pub.from('resultados').update({ idg: 'hack' }).eq('escopo', 'BR').select();
  ok(!up.error && (up.data || []).length === 0, 'NÃO consegue alterar resultados (0 linhas afetadas)');
  const del = await pub.from('resultados').delete().eq('escopo', 'BR').select();
  ok(!del.error && (del.data || []).length === 0, 'NÃO consegue apagar resultados (0 linhas afetadas)');
  const { count } = await sec.from('resultados').select('*', { count: 'exact', head: true }).eq('escopo', 'BR');
  ok(count > 0, 'linhas de Brasil continuam intactas depois das tentativas');
  console.log(ruim ? `\n✖ ${ruim} problema(s)` : '\n✔ banco ok e protegido'); process.exit(ruim ? 1 : 0);
})().catch(e => { console.error('erro:', e.message); process.exit(1); });

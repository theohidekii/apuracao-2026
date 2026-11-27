'use strict';
// Acesso ao Supabase para servidor e ferramentas (nunca para o navegador).
// A chave SECRETA ignora o RLS e escreve no banco: fica só no .env, nunca em arquivo servido ao site.
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..');

function carregarEnv() {
  const f = path.join(RAIZ, '.env');
  if (fs.existsSync(f) && typeof process.loadEnvFile === 'function') process.loadEnvFile(f);   // não sobrescreve variáveis já definidas
}

// secreto: true = chave secreta (escrita); false = chave publicável (só leitura, como no navegador)
function cliente({ secreto = false } = {}) {
  carregarEnv();
  const url = process.env.SUPABASE_URL, chave = secreto ? process.env.SUPABASE_SECRET_KEY : process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !chave) throw new Error(`faltam SUPABASE_URL e ${secreto ? 'SUPABASE_SECRET_KEY' : 'SUPABASE_PUBLISHABLE_KEY'} no .env`);
  const { createClient } = require('@supabase/supabase-js');
  return createClient(url, chave, { auth: { persistSession: false, autoRefreshToken: false } });
}

// a tabela existe? (o PostgREST responde PGRST205/42P01 quando não)
async function tabelaExiste(db, tabela) {
  // leitura real (GET): uma consulta só de contagem (HEAD) não devolve o erro quando a tabela não existe
  const { error } = await db.from(tabela).select('*').limit(1);
  if (!error) return true;
  if (/PGRST205|42P01|schema cache|does not exist|Could not find the table/i.test(`${error.code} ${error.message}`)) return false;
  throw new Error(`${tabela}: ${error.message}`);
}

const TABELAS = ['candidatos', 'resultados', 'resultados_municipios', 'exterior_cidades', 'municipios'];

module.exports = { RAIZ, carregarEnv, cliente, tabelaExiste, TABELAS };

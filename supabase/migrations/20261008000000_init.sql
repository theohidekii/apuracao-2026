-- Apuração 2026: esquema inicial.
-- Rode UMA vez no Supabase: painel do projeto > SQL Editor > New query > cole este arquivo > Run.
-- É idempotente (pode rodar de novo sem estragar nada).
--
-- Segurança: todas as tabelas têm RLS ligado e uma única política de LEITURA pública (a chave publicável do navegador só lê).
-- Ninguém escreve com a chave publicável. Quem escreve é o servidor/ferramentas com a chave secreta, que ignora o RLS.

-- ---------- candidaturas (TSE, dados abertos) ----------
create table if not exists public.candidatos (
  sq          text primary key,                -- id único da candidatura no TSE (nome da foto)
  cargo       text not null,                   -- presidente, governador, senador, deputado-federal, deputado-estadual, deputado-distrital
  uf          text not null,                   -- 'BR' para presidente
  numero      text not null,
  nome_urna   text not null,
  nome        text,
  partido     text,
  situacao    text,
  genero      text
);
create index if not exists candidatos_cargo_uf_idx on public.candidatos (cargo, uf);

-- ---------- resultados por escopo (Brasil, exterior ou UF): uma linha por cargo/turno/escopo ----------
create table if not exists public.resultados (
  ano           int  not null default 2026,
  cargo         text not null,
  turno         int  not null default 1,
  escopo        text not null,                 -- 'BR', 'ZZ' (exterior) ou a sigla da UF em maiúsculas
  idg           text,                          -- id da geração do arquivo no TSE (muda a cada versão nova)
  gerado        text,                          -- "05/10/2026 12:51:47" (carimbo do TSE)
  secoes        numeric,                       -- % de seções apuradas
  eleitorado    bigint,
  lista         jsonb not null,                -- [{sq,n,nm,partido,votos,st}], do mais votado para o menos votado
  atualizado_em timestamptz not null default now(),
  primary key (ano, cargo, turno, escopo)
);

-- ---------- resultados por município: uma linha por UF (formato compacto) ----------
-- dados = { "<código TSE sem zeros>": [[numero, votos], ...] }  (nomes/partidos/fotos vêm da lista da UF ou do Brasil)
create table if not exists public.resultados_municipios (
  ano           int  not null default 2026,
  cargo         text not null,
  turno         int  not null default 1,
  uf            text not null,
  dados         jsonb not null,
  atualizado_em timestamptz not null default now(),
  primary key (ano, cargo, turno, uf)
);

-- ---------- exterior: uma linha por cidade ----------
create table if not exists public.exterior_cidades (
  cod           text primary key,              -- código TSE da localidade
  nome          text not null,
  pais          text,
  cc            text,                          -- código do país (ISO 3166-1 alpha-2)
  lat           double precision,
  lon           double precision,
  eleitores     bigint,
  secoes        int,
  total         bigint,                        -- votos nominais totais da cidade
  lista         jsonb not null,                -- 6 primeiros: [{sq,n,nm,partido,votos}]
  atualizado_em timestamptz not null default now()
);

-- ---------- referência: código do TSE x código do IBGE de cada município ----------
create table if not exists public.municipios (
  uf        text not null,
  cod_tse   text not null,                     -- 5 dígitos
  cod_ibge  text not null,                     -- 7 dígitos (usado na malha do mapa)
  primary key (uf, cod_tse)
);
create index if not exists municipios_ibge_idx on public.municipios (cod_ibge);

-- ---------- RLS: leitura pública, escrita só pela chave secreta ----------
do $$
declare t text;
begin
  foreach t in array array['candidatos', 'resultados', 'resultados_municipios', 'exterior_cidades', 'municipios'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "leitura publica" on public.%I', t);
    execute format('create policy "leitura publica" on public.%I for select to anon, authenticated using (true)', t);
    execute format('grant select on public.%I to anon, authenticated', t);
  end loop;
end $$;

-- ---------- tempo real (opcional, para o futuro): o navegador pode assinar mudanças ----------
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'resultados') then
    alter publication supabase_realtime add table public.resultados;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'resultados_municipios') then
    alter publication supabase_realtime add table public.resultados_municipios;
  end if;
exception when others then null;   -- projeto sem publicação realtime: ignora
end $$;

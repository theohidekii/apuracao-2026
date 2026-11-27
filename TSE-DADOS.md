# Como o TSE distribui os dados da apuração (eleições 2026)

Levantado em 08/10/2026 a partir do app oficial (`resultados.tse.jus.br/oficial/app`) e de sondagem dos arquivos públicos.

## Arquitetura

Não há API nem WebSocket. O TSE publica **arquivos JSON estáticos** num bucket S3 atrás de um CDN (Akamai), e o app oficial apenas os baixa de novo de tempos em tempos (`?nocache=<timestamp>`).

| Item | Valor |
|---|---|
| Base | `https://resultados.tse.jus.br/oficial` |
| Índice mestre | `/comum/config/ele-c.json` (também `.jws`, versão assinada) |
| Ciclo / pleito | `ele2026` / `3220` |
| Eleição federal (Presidente) | `6257` (1º turno), cargo `0001` |
| Eleição estadual | `6259`: Governador `0003`, Senador `0005`, Dep. Federal `0006`, Dep. Estadual `0007` |
| Municípios (códigos TSE) | `/ele2026/6257/config/mun-e006257-cm.json` (cada município tem código TSE `cd`, código IBGE `cdi` e zonas) |

## Arquivos de resultado

```
/ele2026/<eleição>/dados/<escopo>/<escopo>-c<cargo>-e<eleição c/ 6 dígitos>-u.json
```

- Brasil: `dados/br/br-c0001-e006257-u.json`
- Estado: `dados/sp/sp-c0001-e006257-u.json`
- Exterior: `dados/zz/zz-c0001-e006257-u.json`
- Município: `dados/sp/sp71072-c0001-e006257-u.json` (UF + código TSE do município)
- Cada arquivo existe também como `.jws` (mesmo conteúdo, assinado). O `.json` é o mais simples.
- Codificação **ISO-8859-1**; decimais com **vírgula** (`"47,03"`); os campos `...n` (ex.: `pvapn`) trazem mais casas.
- Tamanho: ~9 KB por arquivo da Presidência (~2,4 KB com gzip). Deputados chegam a 275–353 KB por UF.

### Campos que importam
- Carimbo da geração: `dg` (data) + `hg` (hora) e `idg` (id incremental). **`idg` muda a cada versão nova**, então serve para detectar mudança.
- Seções: `s.ts` total, `s.pstn` % apurada. Eleitorado: `e.te`. Votos: `v.vv` válidos, `v.vb` brancos, `v.vn` nulos.
- Candidatos: `carg[0].agr[].par[].cand[]` com `n`, `nmu`, `vap` (votos), `pvapn` (%), `st` (situação: "2º turno", "Eleito"...).

## Cache e frequência (o que decide a velocidade)

- `Cache-Control: max-age≈50–60` e `ETag` em todos os arquivos; o CDN ignora `?nocache=` (mesma chave de cache). **Não dá para furar o cache**: o dado novo aparece a cada ~1 min.
- Portanto o atraso mínimo é a defasagem do próprio TSE (~1 min) + a frequência de consulta. Consultar a cada 5–10 s já pega a atualização assim que o CDN a renova; mais rápido que isso não adianta.
- `If-None-Match` com o `ETag` devolve **304** (sem corpo): um ciclo ocioso com 29 arquivos levou ~90 ms.
- Medido: baixar Brasil + 27 UFs + exterior em paralelo = ~0,6 s e ~270 KB.

## Limites e bloqueio (importante)

- **CORS bloqueado**: qualquer requisição com cabeçalho `Origin` recebe **403**. O navegador não consegue ler direto; é preciso um relay no servidor.
- **Rate limit agressivo**: uma rajada de ~5.500 requisições (todos os municípios, 40 em paralelo) levou a **HTTP 429** do Akamai, e o bloqueio durou mais de 5 minutos (ainda ativo na hora em que este documento foi escrito). Os cabeçalhos `X-RateLimit` (2000–5000/s) não refletem esse limite real.
- Regra prática: ≤ ~15 req/s, poucas conexões paralelas, recuo exponencial no 429.

## Estratégia recomendada

1. **Poll curto, só dos arquivos pequenos**: Brasil + 27 UFs + exterior a cada 5–10 s com `If-None-Match`. É o que mantém o gráfico principal atualizado.
2. **Municípios sob demanda**: só baixar os ~5.570 arquivos municipais das UFs que alguém está olhando (e só quando o arquivo da UF mudar). Nunca todos de uma vez.
3. **Relay + SSE**: o servidor consulta o TSE e empurra para os navegadores por Server-Sent Events, para o TSE ver 1 cliente e não milhares.
4. Para o 2º turno (25/10) o código da eleição muda; ler de `ele-c.json` em vez de fixar (`ELE_FED` em `server/tse-relay.js`).

## Código

Estrutura (Node 22, sem dependências):

| Arquivo | Papel |
|---|---|
| `server/tse-core.js` | Funções puras: monta a URL de cada arquivo, interpreta o JSON (`parseArquivo`), descobre as eleições no índice (`descobrirEleicoes`). |
| `server/poller.js` | Consulta os arquivos com `ETag`/`If-None-Match`, limita a taxa, recua em 429 e emite um evento por arquivo que mudou. |
| `server/tse-relay.js` | Servidor: entrega os eventos por SSE (`/api/stream`), o retrato atual (`/api/estado`), a saúde (`/api/saude`), os municípios sob demanda (`/api/uf/<cargo>/<uf>`) e o próprio site. |
| `historico.js` | No navegador: `aplicarEvento` atualiza os dados em memória; o `app.js` redesenha. |

### Como o gatilho funciona
1. O poller consulta, a cada ~5 s, Brasil + UFs (e exterior) de Presidente e Governador; Senado e Deputados em ciclos mais espaçados.
2. Um arquivo só é reprocessado se o `ETag` mudou **e** o `idg` (id da geração) mudou. Caso contrário o TSE responde 304 e nada acontece.
3. Arquivo novo => evento `atualizacao` por SSE => o navegador atualiza os dados em memória e redesenha (com 250 ms de agrupamento).
4. Arquivo ainda não publicado (404) não é erro: é pego no ciclo em que aparecer.
5. A cada 12 ciclos o poller relê o índice `ele-c.json`. Quando surgir o 2º turno (`t = 2`), ele troca para o código novo, avisa o navegador (evento `eleicao`) e o botão "2º turno" de 2026 é liberado.
6. Municípios só são acompanhados das UFs que alguém abriu no mapa (o TSE bloqueia rajadas).

### Comandos
```
npm test                       # 37 testes (núcleo, coletor, relay ponta a ponta, front)
npm run relay                  # http://localhost:8787  (site + API)
node test/demo-ao-vivo.js      # http://localhost:8788  "TSE" falso republicando o arquivo do Brasil
```
Variáveis: `PORT`, `POLL_MS` (intervalo, 5000), `MAX_RPS` (10).

### Testes (`test/`)
- `tse-core.test.js`: URLs, leitura de arquivos reais (fixtures em `test/fixtures/`), UTF-8, vírgula decimal, descoberta do 2º turno.
- `poller.test.js`: contra um TSE falso (`fake-tse.js`): 304, arquivo novo, mesmo `idg` com `ETag` novo, 404 que depois aparece, 429 e recuo, limite de taxa, descoberta de eleição, municípios sob demanda, laço automático.
- `relay.test.js`: ponta a ponta: arquivo novo no TSE falso chega ao cliente SSE em menos de 1,5 s; `/api/estado`, `/api/saude`; o servidor não expõe `server/`, `test/` nem `tools/`.
- `historico.test.js`: aplicar evento aos dados do gráfico.


## Banco de dados (Supabase)

Os dados de 2026 vivem no Supabase; o site não carrega mais arquivos de resultado.

| Tabela | Conteúdo |
|---|---|
| `resultados` | uma linha por cargo/turno/escopo (`BR`, `ZZ` exterior ou UF): lista de candidatos com votos, `idg`, `% de seções`, eleitorado |
| `resultados_municipios` | uma linha por cargo/turno/UF: `{ "<cod TSE>": [[número, votos], ...] }` (formato compacto) |
| `exterior_cidades` | 186 cidades, com país, coordenadas, eleitores e os 6 primeiros colocados |
| `candidatos` | candidaturas de 2026 (TSE, dados abertos) |
| `municipios` | referência código TSE x código IBGE |

- **Leitura**: o navegador usa a chave **publicável** (`supabase-config.js`) e só consegue ler (RLS: política única de `select`). Inserir, alterar e apagar são recusados.
- **Escrita**: só pelo servidor, com a chave **secreta** do `.env` (nunca vai para o navegador). O relay grava cada arquivo novo do TSE (`server/persistencia.js`).
- **Ao vivo**: o relay continua empurrando as mudanças por SSE; o banco guarda o estado para quem abre a página depois.

### Comandos
```
npm run db:verificar    # tabelas, contagens e teste de segurança (o navegador não pode escrever)
npm run db:carregar     # envia tools/dados-2026 + assets/mapa-mun.json ao banco e confere
npm run relay           # coleta do TSE + grava no banco + serve o site
```
Esquema: `supabase/migrations/20261008000000_init.sql` (rodar uma vez no SQL Editor).

### Pipeline dos dados (fora do site)
`tools/baixar_2026.py` -> `tools/enxugar.py` -> `npm run db:carregar`. Os arquivos intermediários ficam em `tools/dados-2026/` (ignorados pelo git e não servidos). Com o relay rodando, o banco se mantém atualizado sozinho.

### Desempenho
- Ao vivo, só os estados que receberam arquivo novo têm as cores refeitas.
- O relay serve os arquivos do site com gzip e ETag.
- Os municípios são guardados como pares `[número, votos]` e reexpandidos no carregamento (o Presidente: ~620 KB).

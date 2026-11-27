# Apuração 2026

A real-time map of Brazil's 2026 general elections: President, Governors, Senate and Federal Deputies, state by state and city by city, including votes cast abroad.

*Apuração* is Portuguese for "vote count". The interface is in Brazilian Portuguese.

> This is an independent project. It is not affiliated with or endorsed by the Tribunal Superior Eleitoral (TSE), Brazil's electoral court. For official results, see [resultados.tse.jus.br](https://resultados.tse.jus.br/oficial/app).

## Features

- Interactive canvas map of Brazil with zoom, pan, and state and municipality detail
- Tabs for President, Governors, Senate and Federal Deputies
- "Abroad" view with polling cities on a world map
- State search (`Ctrl K`), view sharing and full-screen mode
- Live updates pushed to the browser through Server-Sent Events (SSE)
- Automatic detection of a runoff round in the TSE election index
- No front-end framework and no build step: plain HTML, CSS and JavaScript

## How it works

The TSE has no public API or WebSocket for results. It publishes static JSON files behind a CDN, blocks cross-origin browser requests and rate limits bursts. A small Node.js relay sits in between:

```
TSE static JSON ──poll (ETag)──> relay (Node.js) ──SSE──> browser
                                      │                      ▲
                                      └──upsert──> Supabase ─┘ read only
```

1. The **poller** requests the small result files every 5 seconds with `If-None-Match`, throttles itself and backs off on HTTP 429.
2. A file counts as new only when its `ETag` and its generation id (`idg`) both change.
3. The **relay** pushes each new file to connected browsers over SSE and, if a secret key is configured, saves it to Supabase.
4. The **site** loads the stored state from Supabase and applies live events on top of it.
5. Municipality files are followed only for states that someone is viewing.

Details about the TSE files, their fields, caching and limits are in [TSE-DADOS.md](TSE-DADOS.md) (in Portuguese).

## Getting started

### Requirements

- Node.js 22 or later
- A [Supabase](https://supabase.com) project
- Python 3, only to download the data set (standard library only)

### 1. Install

```bash
git clone https://github.com/theohidekii/apuracao-2026.git
cd apuracao-2026
npm install
```

### 2. Configure Supabase

1. Run [`supabase/migrations/20261008000000_init.sql`](supabase/migrations/20261008000000_init.sql) once in the Supabase SQL Editor.
2. Copy `.env.example` to `.env` and fill in your project URL and keys.
3. Edit [`supabase-config.js`](supabase-config.js) with your project URL and **publishable** key.

| Key | Used by | Access |
|---|---|---|
| Publishable | Browser (`supabase-config.js`) | Read only, enforced by Row Level Security |
| Secret | Server and tools (`.env`) | Read and write. Never commit it or send it to the browser |

### 3. Load the data

```bash
python -I tools/baixar_2026.py cand
python -I tools/baixar_2026.py uf
python -I tools/baixar_2026.py mun
python -I tools/enxugar.py
python -I tools/exterior.py geo
python -I tools/exterior.py votos
python -I tools/exterior.py montar
npm run db:carregar
```

Candidate photos are already in `assets/fotos/`. The municipality step makes thousands of requests and is deliberately slow to stay within the TSE limits. Downloads can be resumed.

### 4. Run

```bash
npm run relay
```

Open <http://localhost:8787>. Without a secret key the relay still runs, but it does not write to the database.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8787` | HTTP port |
| `POLL_MS` | `5000` | Polling interval in milliseconds |
| `MAX_RPS` | `10` | Maximum requests per second to the TSE |

The front end looks for the relay on the same origin when served from port 8787, and otherwise also tries `http://localhost:8787`.

## API

| Endpoint | Description |
|---|---|
| `GET /api/saude` | Health: last update, errors, rate-limit hits, connected clients |
| `GET /api/estado` | Current snapshot. Filter with `?cargos=presidente,senador` |
| `GET /api/uf/<office>/<state>` | Municipality results for a state, which the relay then keeps following |
| `GET /api/stream` | SSE stream with `atualizacao` (new data), `eleicao` (election change) and `pausa` (rate limited) events |

Office names are in Portuguese: `presidente`, `governador`, `senador`, `deputado-federal`.

## Commands

| Command | Description |
|---|---|
| `npm run relay` | Start the collector and web server |
| `npm test` | Run the test suite |
| `npm run db:verificar` | Check tables, row counts and that the publishable key cannot write |
| `npm run db:carregar` | Upload the downloaded data to Supabase |
| `node test/demo-ao-vivo.js` | Live demo on port 8788, fed by a fake TSE server |

The demo needs no real TSE traffic. The tests in `test/supabase.test.js` query a real Supabase project, so they pass only after the schema and data are loaded. The other tests run against local fixtures and a fake server.

## Project structure

```
├── index.html, styles.css    Page shell and styles
├── app.js                    Map, interface and live updates
├── historico.js              Data loading, party colors and result calculations
├── supabase-config.js        Public Supabase settings for the browser
├── server/
│   ├── tse-core.js           TSE URLs and file parsing
│   ├── poller.js             Polling, ETags, throttling and backoff
│   ├── tse-relay.js          Web server, API and SSE
│   ├── persistencia.js       Batched writes to Supabase
│   └── db.js                 Supabase client
├── supabase/migrations/      Database schema and security policies
├── tools/                    Data download, compaction and upload scripts
├── test/                     Tests, fake TSE server and fixtures
└── assets/                   Map geometry, fonts and candidate photos
```

## Data sources

- Results, candidacies and candidate photos: Tribunal Superior Eleitoral (TSE)
- Coordinates of cities abroad: [Nominatim](https://nominatim.org/), © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors

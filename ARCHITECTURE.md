# Arquitetura — Montanha Music Lab

> Este documento mapeia o repositório como ele está na branch `montanha-music-lab`.
> O README da raiz ainda é o do upstream Spotube e não descreve as partes Montanha —
> ver [docs/MONTANHA.md](docs/MONTANHA.md) para o mapa Montanha vs. upstream.

## As 3 frentes

| Frente | O que é | Stack confirmada | Onde vive |
|---|---|---|---|
| **Spotube KMP** | App original do upstream (desktop / Android / iOS) | Kotlin 2.4.21, JVM target 11, Gradle multi-módulo (`:composeApp`, `:plugin_interfaces`, `:js_plugin_example`); JDK 21 + Rust (Gobley) para build | `composeApp/`, `plugin_interfaces/`, `js_plugin_example/`, `iosApp/` |
| **web / MusFy (Electron)** | Player desktop Windows + serviço local | Electron + Vite; pacote `montanha-desktop-web`; testes com Vitest (`npm test`); build Electron via `electron-builder` | `web/` (ver `web/README.md`) |
| **apps/montanha-bento (PWA)** | PWA web de streaming e playlists, integrada ao Supabase | React 18, Vite 5, Tailwind 3, `@supabase/supabase-js` ^2.119.0; scripts `dev` / `build` / `preview` (sem teste/lint) | `apps/montanha-bento/` |

Comandos principais (confirmados nos arquivos):

- KMP — rodar desktop: `./gradlew :composeApp:run`; build Android debug:
  `./gradlew :composeApp:assembleStableDebug`; checks: `:composeApp:check`
  (ver `AGENTS.md` na raiz, que detalha só a parte KMP).
- MusFy — `npm run dev`, `npm run build`, `npm run build:electron`, `npm test`
  (`web/package.json`). O serviço local sobe na porta **3001** e os dados ficam em
  `%ProgramData%\MusFy` (ver `web/README.md`).
- Bento — `npm run dev`, `npm run build` (`tsc && vite build`), `npm run preview`
  (`apps/montanha-bento/package.json`).

## Onde cada frente deploya

- **Vercel (raiz):** `vercel.json` na raiz instala e builda o bento
  (`installCommand`: `npm install && npm install --prefix apps/montanha-bento`;
  `buildCommand`: `npm run build --prefix apps/montanha-bento`;
  `outputDirectory`: `apps/montanha-bento/dist`). Rewrites: `/api/*` → `/api/$1`
  (funções serverless) e o resto → `/index.html` (SPA).
- **Cloudflare Workers:** `wrangler.jsonc` define o worker `montanha-music-lab`
  (`main`: `worker.js`) servindo os mesmos assets do bento
  (`./apps/montanha-bento/dist`, `not_found_handling: single-page-application`).
- **Qual serve a produção — a confirmar.** `vercel.json` e `wrangler.jsonc` coexistem
  no repositório e nenhum documento diz qual deploy é o oficial. Não assumir.
- **MusFy desktop:** não deploya na web — é distribuído como instalador Windows
  (`MusFy.exe`) via GitHub Releases (`npm run release:github`, ver `web/README.md`).
- **Spotube KMP:** builds de desktop/Android/iOS via Gradle; sem deploy web.

## As 4 cópias de `api/` — qual serve produção

Existem quatro diretórios de funções serverless com conteúdos diferentes:

| Diretório | Conteúdo confirmado (listagem) |
|---|---|
| `api/` | `sync.js`, `signup.js`, `search.js`, `stream.js`, `spotify.js`, `youtube-search.js`, `debug-stream.js`, `spotify/`, `youtube/` |
| `web/api/` | `signup.js`, `spotify/`, `youtube/` (sem `sync.js`) |
| `apps/montanha-bento/api/` | `sync.js`, `search.js`, `stream.js`, `spotify.js`, `youtube-search.js`, `debug-stream.js` (sem `signup.js`) |
| `functions/api/` | `stream.js`, `youtube-search.js` (só essas duas) |

**O que dá para afirmar:** no deploy Vercel da raiz, as funções servidas em `/api/*`
são as de `api/` (os rewrites do `vercel.json` da raiz apontam para `/api/$1`, e as
funções Vercel vivem em `api/` na raiz). **O resto é "a confirmar":** não há documento
dizendo para que servem `web/api/`, `apps/montanha-bento/api/` e `functions/api/`,
nem se alguma delas é usada por outro deploy (ex.: o worker Cloudflare usa
`worker.js`, não `functions/api/`). Não apague nenhuma cópia sem essa confirmação.

## Dados e Supabase

- O bento lê o Supabase via variáveis `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_ANON_KEY` e `VITE_SUPABASE_PUBLISHABLE_KEY`
  (ver `apps/montanha-bento/.env.example`).
- As funções `api/sync.js` usam `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`
  (variáveis de ambiente no servidor; ver `.env.example` na raiz).
- O front web (MusFy) usa `VITE_API_BASE_URL` (ver `web/src/services/api.ts`).

## Estado de segurança (2026-12-06, branch `montanha-music-lab`)

O PR #1 (aberto, não mergeado) corrige os achados críticos C1–C4 da auditoria de
2026-12-05. Na branch, **ainda estão presentes**:

- **C1:** valores em claro no código — 2 ocorrências de padrão JWT em
  `apps/montanha-bento/vite.config.ts` e 2 em `apps/montanha-bento/src/lib/supabase.ts`
  (contagem por padrão, valores **não** reproduzidos aqui); o PR #1 diz remover.
- **C2:** `composeApp/montanha-release.jks` commitado; `.gitignore` **não** ignora
  `*.jks` / `*.keystore`.
- **C3:** `api/sync.js` mantém lista fixa de UUIDs/e-mails e espelhamento entre
  aparelhos (o PR #1 diz remover).
- **C4:** rotas `api/signup.js` e `web/api/signup.js` seguem existindo.

Nada disso é removido por este PR de documentação. Passos manuais (revogar a chave
vazada no Supabase, apagar o keystore, corrigir o workflow de release) estão no
PR #1 e em [SECURITY.md](SECURITY.md). **Não coloque em produção sem eles.**

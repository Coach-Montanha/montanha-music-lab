# Montanha vs. upstream Spotube

Este repositório é um **fork/rebrand parcial do [Spotube](https://github.com/KRTirtho/spotube)**
(Kotlin Compose Multiplatform, AGPL-3.0) com três frentes Montanha por cima. O README da
raiz ainda é o do Spotube original — este arquivo marca o que é upstream e o que é Montanha.

## O que é upstream (Spotube)

- App KMP em `composeApp/` (desktop / Android / iOS), `plugin_interfaces/`,
  `js_plugin_example/`, `iosApp/`.
- `README.md` (raiz), `CONTRIBUTION.md`, `CHANGELOG.md` (128 KB, só upstream),
  `CODE_OF_CONDUCT.md`, `PRIVACY_POLICY.md` — todos herdados do Spotube, sem menção
  a Montanha.
- `AGENTS.md` (raiz) — excelente para a parte KMP, mas silencia sobre `web/`,
  `apps/montanha-bento/`, `api/`, Supabase e Vercel.
- Workflows em `.github/workflows/` (release/publish/maven) — herdados, com o
  `else` que escreve keystore + senhas fixas no CI (achado C2, ver SECURITY.md).

## O que é Montanha

| Parte Montanha | Onde | O que faz |
|---|---|---|
| **MusFy Desktop** | `web/` | Player Electron + serviço local (porta 3001, `%ProgramData%\MusFy`, serviço Windows `MusFyHostService`). Ver `web/README.md`. |
| **Montanha Bento (PWA)** | `apps/montanha-bento/` | PWA React/Vite de streaming e playlists, integrada ao Supabase; é o que a Vercel deploya (ver `vercel.json` na raiz). Sem README próprio — ver [ARCHITECTURE.md](../ARCHITECTURE.md). |
| **Sync de playlists** | `api/sync.js` (+ cópias em `web/api/`, `apps/montanha-bento/api/`, `functions/api/`) | Sincroniza playlists com o Supabase. Quatro cópias sem documento de qual serve produção — ver [ARCHITECTURE.md](../ARCHITECTURE.md). |
| **Signup via Admin API** | `api/signup.js`, `web/api/signup.js` | Criação de usuários via Admin API (achado C4 — remoção pendente no PR #1). |
| **Deploy web** | `vercel.json` (raiz), `wrangler.jsonc` + `worker.js` | Vercel builda o bento; Cloudflare Workers serve os mesmos assets. Qual é produção — a confirmar. |
| **Scripts de suporte** | `scripts/` (`autocura.mjs`, `heal_alberto_full.mjs` etc.) | Automação e cura de dados do ecossistema. |
| **Branding Montanha** | `apps/montanha-bento/`, `package.json` (raiz: `montanha-music-repo`) | Nome, descrição e identidade Montanha Music. |

## O que falta documentar (não inventado aqui)

- Qual deploy web é o oficial (Vercel ou Cloudflare Workers).
- Para que serve cada cópia de `api/` e qual é a canônica.
- `apps/montanha-bento/` não tem README próprio.
- `AGENTS.md` não cobre as partes Montanha (`web/`, bento, `api/`, Supabase, Vercel).
- `CONTRIBUTION.md` é o guia do Spotube, não do Montanha.

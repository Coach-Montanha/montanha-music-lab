# Política de Segurança — Montanha Music Lab

## Reportando uma vulnerabilidade

Encontrou uma falha de segurança? **Não abra issue pública.** Abra um
[Security Advisory privado](https://github.com/Coach-Montanha/montanha-music-lab/security/advisories/new)
ou contate direto o mantenedor do repositório (Coach Montanha), descrevendo o
problema, o impacto e como reproduzir. Aguarde a correção antes de divulgar.

## Regras básicas

- Nunca commite segredos: chaves Supabase (`service_role` ou qualquer chave privada),
  keystores (`.jks` / `.keystore`), senhas ou tokens. A `service_role` vive **só** em
  variável de ambiente no servidor (`SUPABASE_SERVICE_ROLE_KEY`) e **nunca** no front
  ou no código.
- O front (bento) usa só chaves públicas: `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_ANON_KEY`, `VITE_SUPABASE_PUBLISHABLE_KEY`.
- Builds de release Android são assinados só via segredos do CI / `local.properties`,
  nunca com keystore commitado.

## Achados críticos conhecidos (PR #1 aberto, não mergeado)

Auditoria de 2026-12-05, correções no PR #1
(`fix/seguranca-criticos-c1-c4` → `montanha-music-lab`):

| Achado | Estado na branch `montanha-music-lab` | Correção |
|---|---|---|
| C1 — `service_role` vazada em claro no código | Presente: padrão JWT encontrado em `apps/montanha-bento/vite.config.ts` (2 ocorrências) e `apps/montanha-bento/src/lib/supabase.ts` (2) — valores não reproduzidos aqui | PR #1 + **revogar a chave no Supabase e gerar outra (manual, Coach)** |
| C2 — keystore Android commitado + senhas fixas no CI | Presente: `composeApp/montanha-release.jks` no repo; `.gitignore` não ignora `*.jks`/`*.keystore`; workflow de release mantém o `else` que escreve keystore + senhas | PR #1 + **corrigir o workflow manualmente (o GitHub App não tem permissão de workflows) e gerar novo keystore (manual, Coach)** |
| C3 — `/api/sync` sem autenticação adequada | Híbrido: `api/sync.js` exige JWT, mas mantém lista fixa de UUIDs/e-mails e espelhamento entre aparelhos | PR #1 |
| C4 — `/api/signup` cria usuários via Admin API sem CAPTCHA/rate-limit | Presente: `api/signup.js` e `web/api/signup.js` seguem existindo | PR #1 |

> Não coloque em produção sem mergear o PR #1 **e** fazer os passos manuais: revogar
> a `service_role` vazada no Supabase, gerar um novo keystore + segredos de CI e
> limpar o histórico do Git (ou trocar de projeto Supabase), conforme o PR #1.

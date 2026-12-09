# Contributor and agent guidelines

This file describes how to work in this repository. It replaces an earlier
Turkish-language persona prompt ("AI Orchestrator OS") that described a
different product and was loaded as authoritative instructions for every AI
agent working here. Nothing in the old file is current guidance.

The product is **ALO AI**: a multi-provider AI gateway with an operator console.
See [README.md](README.md) for the architecture and
[docs/SECURITY.md](docs/SECURITY.md) for the security model.

## Ground rules

1. **The `/api` surface is private.** Every new route under `/api` must be gated
   with `requireAdminOrSession`. Promote routes with `requireAdmin` only when they
   must not be reachable from a browser session at all (the gateway control
   plane does this deliberately).
2. **The `/v1` surface is public but authenticated.** Never add a route to `/v1`
   that skips `verifyAloApiKey`, and never accept a credential from a query
   string.
3. **Credentials do not belong in the browser.** Use `/api/credentials`; never
   write a key to `localStorage`, `sessionStorage` or a cookie.
4. **All user-supplied URLs go through `checkUpstreamUrl`.** A syntactically
   valid URL is not a safe URL.
5. **All file paths go through `resolveContainedPath`.** Do not hand-roll
   `startsWith` checks — a prefix-sibling directory defeats them.
6. **Secrets never reach logs.** Wrap anything loggable in `redactSecretsInText`
   and log URLs via `safeUrlForLog`.
7. **Never break the store.** Changes to `gatewayStore.ts` must keep existing
   stores readable. Migrations are additive with safe defaults.
8. **No silent model ids.** Model identifiers must exist upstream, or be resolved
   through `resolveOfficialModelId()`.

## Verification before every commit

```bash
npm run lint              # tsc --noEmit must be clean
npm run test:unit
npm run build
npm run test:integration
```

Integration tests boot the real bundle against a throwaway data directory. Never
point a test at a real `ALO_GATEWAY_DATA_DIR`, a real ledger or real provider
credentials.

## Testing conventions

- `node:test` via `tsx`; no new framework.
- Unit tests in `tests/unit`, integration tests in `tests/integration`.
- Integration tests use `tests/helpers/server.ts`, which allocates a free port,
  creates a temp data dir and a throwaway admin token, and kills the child on
  teardown.
- New security behaviour needs **both** a rejection test and an authorized
  success test. A 401 alone does not prove a fix.
- Build fixtures in code (`tests/helpers/pdf.ts`), not as binaries.

## Style

- TypeScript strict mode; `./node_modules/.bin/tsc`, never `npx tsc`.
- Prettier config is in `.prettierrc.json`; run `npm run format`.
- Prefer a small named module in `src/core/**` over another 500-line block in
  `server.ts`.

## Never

- Commit `.env`, a master key, a store file or a backup archive.
- Reset, truncate or replace the production ledger or gateway store.
- Rotate the encryption key without a backup and a documented migration.
- Deploy without an explicit instruction to deploy.
- Ignore a failing test by loosening the assertion.

# Quota Rotation Loop — single-key facade, internal provider loop

How Alo AI turns many free-tier providers (weekly/monthly token budgets,
expiring offers, sidecars) into **one** public surface — without breaking
when any single provider runs dry. Everything internal to this loop stays
inside this project; other projects only ever see the Alo facade.

## The one public surface

- Base URL: `https://api.alolabs.net/v1` (`CANONICAL_ALO_BASE_URL`).
- Credential: a single **Alo API key** (`alo-live-…`) per client/project,
  issued and revocable in the gateway vault. `verifyAloApiKey` enforces
  scope (`chat`, `image`, `video`, `audio`, `embeddings`, `tools`, `admin`),
  optional model allowlist, RPM and the key's daily token quota.
- Provider credentials, sidecar URLs and the registry in
  `docs/RESOURCE_CATALOG.md` are **never exposed** to other projects.
  Provider secrets are encrypted at rest in the gateway store and are
  never returned by any API (snapshot strips `encryptedSecret`).

## The loop (per request)

```
client ──Alo key──▶ gatewayRouter ──verifyAloApiKey──▶ gatewayEngine
                                                              │
                          getCandidateAccountsForProvider ◀───┘
                          (roll day + week/month windows,
                           skip exhausted / cooling / unhealthy,
                           sort by rotation strategy)
                                                              │
                          upstream call via pinned outboundFetch
                          (SSRF-validated, resolve-once, TLS on)
                                                              │
                          recordAccountOutcome + quota ledger
                          (accounting: tokens, success, 429/backoff)
                                                              │
                          failure or exhaustion ──▶ next candidate,
                          then next provider (engine failover)
```

Rotation strategies (`AccountRotationStrategy`): `least_used`,
`priority_failover`, `weighted`, `round_robin` (default).

## Quota windows (day / week / month)

Free tiers usually budget by week or month, not by day. Each provider
account may therefore carry a longer-window budget **in addition to** its
daily quota:

| Field | Meaning |
|---|---|
| `quotaWindow` | `"day"` \| `"week"` \| `"month"` |
| `windowTokenQuota` | Token budget for the window |
| `usedTokensInWindow` | Tokens consumed in the current window (accounted on every recorded outcome) |
| `usageWindowKey` | `YYYY-MM-DD` · ISO `YYYY-Www` · `YYYY-MM` (UTC) |
| `windowResetsAt` | Next rollover instant (UTC): next midnight / next Monday 00:00 / next month day 1 |

Behaviour (`gatewayStore.ts`):

- Windows roll **lazily** at their boundary (same pattern as the daily
  roll): counters reset without any scheduler or cron.
- Candidate selection skips accounts whose window budget is exhausted —
  the loop moves to the next account, then the next provider, automatically.
- After reset, the account is eligible again with a fresh budget. No
  operator action, no permanent bricking.
- Records created before windows existed adopt the current window key
  without discarding counters (graceful upgrade).
- Set per account via `POST /gateway/accounts` / `PATCH /gateway/accounts/:id`
  with `{ "quotaWindow": "week", "windowTokenQuota": 5000000 }` (admin).
  Changing the window kind resets the window counter; changing only the
  budget keeps it. Window status is visible per account in the gateway
  snapshot (`getWindowQuotaStatus`).

## Agent accounting ("virtual office" bookkeeping)

- Every completed upstream call appends a `QuotaLedgerEntry` and updates
  the account + Alo-key counters (`recordAccountOutcome`,
  `recordQuotaLedgerEntry`); `computeQuotaSummary` aggregates spend.
- 429/402 responses put the account into cooldown backoff instead of
  hammering an exhausted free tier; 401/403 marks `needs_reauth`.
- The snapshot (`getPublicGatewaySnapshot`) is the office dashboard:
  per-account daily quota, window quota/usage/reset, health, cooldown.

## Discovery scout (finding tomorrow's free tiers)

`discover_free_providers_tool` searches GitHub for currently popular
free LLM / API-gateway repositories and returns **candidates only**
(repo, stars, description, topics). Design rules:

- Transport is the pinned `outboundFetch`; the optional `GITHUB_TOKEN`
  lives in server env, is sent only as a header to `api.github.com`, and
  is never returned or logged.
- **Nothing auto-registers.** Promotion is deliberate and human/operator
  driven: review candidate → build adapter if needed → add
  `providerRegistry` spec → create vault account **with its quota
  window** → tests → INTEGRATED in `docs/RESOURCE_CATALOG.md`.
- This keeps the loop safe: a trending repo can be supply-chain poison,
  so discovery widens the funnel without widening trust.

## Self-sufficiency direction (honest roadmap)

- **Local-first options already exist in the loop:** Ollama and loopback
  sidecars (OmniRoute, 9router-class gateways) are registry specs whose
  "quota" is your own hardware — they never expire.
- **Agent knowledge accumulates in-project:** curated skills/prompts
  (`src/data/*`, prompt library) and the agent memory store compound
  over time. This is operational training (better instructions, tools
  and routing), not model weight training inside this repository.
- **Rotation absorbs churn:** when a free tier ends, its window/account
  drains, the loop rotates onward, and the discovery scout surfaces
  replacements for operator review — the facade (`api.alolabs.net` +
  one Alo key) does not change for downstream projects.

## Security invariants (unchanged by the loop)

- All upstream HTTP (providers **and** GitHub search) goes through the
  pinned `outboundFetch` (SSRF/rebinding protection) — see
  `OUTBOUND_HTTP_POLICY.md` and `SECURITY_ENDPOINT_MATRIX.md`.
- Code execution remains confined to `sandboxRunner` (architecture
  guard: `npm run check:architecture`).
- New providers join only via the promotion path above; cookie-session
  or unverified services are never wired as providers directly.

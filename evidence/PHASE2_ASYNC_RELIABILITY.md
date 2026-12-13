# Evidence — Phase 2: Async Error Reliability

Generated: 2026-12-12 · Branch `arena/e4b17b56-alo-ai`

---

## F2.1 — Async route rejections escaped the central error middleware

- **Original + severity:** High (review M-series + mission) — Express 4 does not
  await async handlers; a rejected promise inside a handler bypassed
  `terminalErrorHandler`, leaving the request hanging and the rejection
  unobserved.
- **File:line:** `server.ts:405` (`handle = asyncRoute(...)`),
  `src/core/utils/asyncRoute.ts` (`asyncRoute`, `wrapAsyncRoutes`,
  `resolveStack`), `src/core/gateway/gatewayRouter.ts` (both factories call
  `wrapAsyncRoutes(router)` before `return router` — control plane ~line 1420,
  v1 ~line 955).
- **Root cause:** no wrapper around handlers/routers.
- **Exact change:** `asyncRoute` converts every handler into a wrapped async
  function that funnels rejections to `next(err)`; `wrapAsyncRoutes` walks the
  Express stack (supports `app._router.stack`, `router.stack`, Express 5
  `.router.stack`) and wraps every layer, idempotently via `__aloAsyncWrapped`.
- **Regression tests:** `tests/unit/asyncRoute.test.ts` (3 tests: rejection
  reaches central middleware, non-Error rejection normalised, double-wrap is a
  no-op), `tests/integration/errorHandling.test.ts` (3 tests).
- **Result:** green.
- **Status:** **VERIFIED FIXED**

## F2.2 — No process-level handlers for unhandled rejections/exceptions

- **Original + severity:** High — an unhandled rejection killed the process with
  no diagnostics and no request draining.
- **File:line:** `src/core/utils/processLifecycle.ts`
  (`installProcessGuards`, `createGracefulShutdown`),
  `server.ts` `startServer()`.
- **Exact change:** `unhandledRejection` / `uncaughtException` emit a redacted
  structured `fatal.*` JSON line and call `shutdown(reason, 1)`; SIGTERM/SIGINT
  call `shutdown(reason, 0)`; double shutdown is a no-op; a 10 s force timer
  exits 1 if draining stalls. Guards accept an injectable `target` (tests use a
  fake EventEmitter instead of the real process).
- **Regression tests:** `tests/unit/processLifecycle.test.ts` (5 tests:
  drain-during-request, force-exit, rejection→fatal, exception→fatal,
  disposer), `tests/integration/asyncResilience.test.ts`
  ("upstream timeout … process stays alive", "SIGTERM → exit 0").
- **Result:** 5/5 + integration green.
- **Status:** **VERIFIED FIXED**

## F2.3 — Error responses leaked stack traces / internal detail

- **Original + severity:** Medium — production error bodies/ logs carried stacks.
- **File:line:** `server.ts` `terminalErrorHandler` (structured JSON
  `evt:"route_error"` with `safeUrlForLog`, redacted message/stack; stacks
  omitted when `NODE_ENV === "production"`).
- **Regression tests:** `tests/integration/asyncResilience.test.ts`
  ("must not leak … ` at `") , `tests/unit/redaction.test.ts`.
- **Result:** green — the client envelope never contains `    at ` and log
  lines pass redaction.
- **Status:** **VERIFIED FIXED**

## F2.4 — Graceful shutdown hung on keep-alive sockets (found during Phase 2)

- **Original + severity:** Medium (new defect found while implementing the
  drain): `server.close()` waits for idle keep-alive sockets, so SIGTERM never
  completed and the force timer always fired.
- **File:line:** `src/core/utils/processLifecycle.ts` (100 ms repeating
  `closeIdleConnections()` kick until close completes).
- **Regression test:** `tests/unit/processLifecycle.test.ts` "drain" test polls
  up to 3 s for exit 0 with an in-flight request.
- **Result:** green.
- **Status:** **VERIFIED FIXED**

## F2.5 — Upstream failure modes surfacing as crashes or hangs

- **Original + severity:** Medium — upstream timeout, malformed provider body,
  storage read failure, audit-log write failure.
- **File:line:** covered by the same central error path (`server.ts`).
- **Regression tests:** `tests/integration/asyncResilience.test.ts` (5 tests,
  all using local mocks with `mockMode: hang|html|ok` — mock, not live).
- **Result:** 5/5 green; each failure returns a clean `{success:false,error}`
  envelope and the process stays serving (`/healthz` 200 afterwards).
- **Status:** **VERIFIED FIXED**

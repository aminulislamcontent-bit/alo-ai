import type { NextFunction, Request, Response } from "express";

/**
 * Centralised Express async error capture (Phase 2 — async error reliability).
 *
 * Express 4 does not observe promises returned by route handlers: a rejected
 * async handler becomes an unhandled rejection, which terminates the process
 * on modern Node. Every async route must either use `asyncRoute`/`handle` at
 * registration time or be post-processed with `wrapAsyncRoutes`, which
 * retro-fits the same guarantee onto an already-built app or router so that
 * every rejection reaches the centralised (redacting) error middleware.
 */
export type AsyncRouteHandler = (req: Request, res: Response, next: NextFunction) => unknown;

/** Wraps a single route handler: sync throws and rejections both go to next(). */
export function asyncRoute(handler: AsyncRouteHandler) {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      const out = handler(req, res, next);
      if (out && typeof (out as Promise<unknown>).then === "function") {
        (out as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

interface WrapableLayer {
  route?: { stack?: Array<{ handle?: unknown; __aloAsyncWrapped?: boolean }> };
}

/**
 * Express keeps registered routes in different places depending on version and
 * object: `router.stack` for Router instances, `app._router.stack` for Express 4
 * applications (created lazily on first registration), `app.router.stack` for
 * Express 5. Resolve whichever exists.
 */
function resolveStack(target: unknown): WrapableLayer[] | null {
  const t = target as { stack?: unknown; _router?: { stack?: unknown }; router?: { stack?: unknown } };
  if (Array.isArray(t?.stack)) return t.stack as WrapableLayer[];
  if (Array.isArray(t?._router?.stack)) return t._router.stack as WrapableLayer[];
  if (Array.isArray(t?.router?.stack)) return t.router.stack as WrapableLayer[];
  return null;
}

/**
 * Wraps every route handler registered so far on an Express app or router.
 * Idempotent: already-wrapped handlers are skipped, so calling this more than
 * once (app + factory) is safe. Throws when the target exposes no route stack
 * at all — a silent no-op would quietly reintroduce the crash-on-rejection bug.
 */
export function wrapAsyncRoutes(target: unknown): void {
  const stack = resolveStack(target);
  if (!stack) {
    throw new TypeError("wrapAsyncRoutes: target exposes no Express route stack");
  }
  for (const layer of stack) {
    const route = layer?.route;
    if (!route || !Array.isArray(route.stack)) continue;
    for (const entry of route.stack) {
      if (entry.__aloAsyncWrapped) continue;
      const original = entry.handle;
      if (typeof original !== "function") continue;
      const originalFn = original as AsyncRouteHandler;
      entry.handle = asyncRoute((req, res, next) => originalFn(req, res, next));
      entry.__aloAsyncWrapped = true;
    }
  }
}

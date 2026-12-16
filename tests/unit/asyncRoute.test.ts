import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "net";
import { asyncRoute, wrapAsyncRoutes } from "../../src/core/utils/asyncRoute";

/**
 * Phase 2 — rejected async handlers must reach centralised error middleware
 * (never the process level), and the wrapper must be idempotent.
 */

async function withApp(
  app: express.Express,
  run: (base: string) => Promise<void>
): Promise<void> {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await run(base);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function collectRejections(): { events: unknown[]; dispose: () => void } {
  const events: unknown[] = [];
  const listener = (reason: unknown) => events.push(reason);
  process.on("unhandledRejection", listener);
  return {
    events,
    dispose: () => process.off("unhandledRejection", listener)
  };
}

describe("asyncRoute wrapper", () => {
  it("routes a rejected async handler to error middleware, not the process", async () => {
    const app = express();
    app.get(
      "/boom",
      asyncRoute(async () => {
        await new Promise((r) => setTimeout(r, 5));
        throw new Error("async kaboom");
      })
    );
    app.use(((err: any, _req: any, res: any, _next: any) => {
      res.status(500).json({ handled: true, message: err.message });
    }) as express.ErrorRequestHandler);

    const collector = collectRejections();
    try {
      await withApp(app, async (base) => {
        const res = await fetch(`${base}/boom`);
        assert.equal(res.status, 500);
        const body = await res.json();
        assert.equal(body.handled, true);
        assert.equal(body.message, "async kaboom");
      });
      // Give any stray rejection a tick to surface, then assert none did.
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(collector.events.length, 0, "rejection escaped to the process");
    } finally {
      collector.dispose();
    }
  });

  it("routes sync throws to error middleware as well", async () => {
    const app = express();
    app.get(
      "/sync-boom",
      asyncRoute(() => {
        throw new Error("sync kaboom");
      })
    );
    app.use(((err: any, _req: any, res: any, _next: any) => {
      res.status(500).json({ handled: true, message: err.message });
    }) as express.ErrorRequestHandler);

    await withApp(app, async (base) => {
      const res = await fetch(`${base}/sync-boom`);
      assert.equal(res.status, 500);
      const body = await res.json();
      assert.equal(body.message, "sync kaboom");
    });
  });

  it("wrapAsyncRoutes retro-fits a router and is idempotent", async () => {
    const router = express.Router();
    router.get("/reject", async () => {
      await new Promise((r) => setTimeout(r, 1));
      throw new Error("router boom");
    });
    router.get("/ok", async (_req, res) => {
      res.json({ ok: true });
    });

    wrapAsyncRoutes(router);
    wrapAsyncRoutes(router); // second pass must not double-wrap

    const app = express();
    app.use("/r", router);
    app.use(((err: any, _req: any, res: any, _next: any) => {
      res.status(502).json({ handled: true, message: err.message });
    }) as express.ErrorRequestHandler);

    const collector = collectRejections();
    try {
      await withApp(app, async (base) => {
        const bad = await fetch(`${base}/r/reject`);
        assert.equal(bad.status, 502);
        const body = await bad.json();
        assert.equal(body.handled, true);
        assert.equal(body.message, "router boom");

        const good = await fetch(`${base}/r/ok`);
        assert.equal(good.status, 200);
        assert.deepEqual(await good.json(), { ok: true });
      });
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(collector.events.length, 0, "rejection escaped to the process");
    } finally {
      collector.dispose();
    }
  });
});

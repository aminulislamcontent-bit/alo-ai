import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import type { AddressInfo } from "net";
import {
  createGracefulShutdown,
  installProcessGuards
} from "../../src/core/utils/processLifecycle";

describe("graceful shutdown", () => {
  it("drains an active request before exiting", async () => {
    const started: string[] = [];
    const srv = http.createServer((req, res) => {
      started.push(req.url || "");
      // Simulate an in-flight workload that outlives the shutdown signal.
      setTimeout(() => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ finished: true }));
      }, 250);
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const port = (srv.address() as AddressInfo).port;

    const exits: number[] = [];
    const logs: Array<Record<string, unknown>> = [];
    const shutdown = createGracefulShutdown(srv, {
      exit: (code) => exits.push(code),
      log: (e) => logs.push(e),
      forceMs: 5_000
    });

    // Fire a request, then shut down while it is still being served.
    const pending = fetch(`http://127.0.0.1:${port}/slow`);
    await new Promise((r) => setTimeout(r, 50));
    const initiated = shutdown("test-drain", 0);
    assert.equal(initiated, true);
    assert.equal(shutdown.shuttingDown, true);
    assert.equal(shutdown("second-call", 1), false, "second shutdown must be a no-op");

    const res = await pending;
    assert.equal(res.status, 200, "in-flight request must complete during shutdown");
    assert.deepEqual(await res.json(), { finished: true });

    // close() callback fires only after the active request finished and the
    // idle keep-alive socket has been kicked (interval-driven).
    const deadline = Date.now() + 3_000;
    while (exits.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.deepEqual(exits, [0], "exit exactly once, after drain");
    assert.ok(logs.some((l) => l.evt === "shutdown.start"));
    assert.ok(logs.some((l) => l.evt === "shutdown.drained"));
    assert.equal(started.length, 1);
  });

  it("force-exits when a request never completes", async () => {
    const srv = http.createServer(() => {
      /* intentionally never responds */
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));

    const exits: number[] = [];
    const shutdown = createGracefulShutdown(srv, {
      exit: (code) => exits.push(code),
      log: () => undefined,
      forceMs: 150
    });
    shutdown("stuck", 1);

    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(exits, [1], "force timer must exit with the failure code");
    // Release the listener so the test runner can exit (the fake exit() did
    // not actually terminate this process).
    srv.closeAllConnections?.();
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  });
});

describe("process guards", () => {
  it("treats an unhandled rejection as fatal: logs structured diagnostics and shuts down", async () => {
    const { EventEmitter } = await import("node:events");
    const fakeProcess = new EventEmitter();
    const logs: Array<Record<string, unknown>> = [];
    const shutdowns: Array<{ reason: string; code?: number }> = [];
    const dispose = installProcessGuards({
      shutdown: (reason, code) => {
        shutdowns.push({ reason, code });
        return true;
      },
      log: (e) => logs.push(e),
      target: fakeProcess as unknown as Pick<NodeJS.Process, "on" | "off">
    });
    try {
      fakeProcess.emit("unhandledRejection", new Error("background failure sk-secret-abc"));
      assert.equal(shutdowns.length, 1);
      assert.equal(shutdowns[0].reason, "unhandledRejection");
      assert.equal(shutdowns[0].code, 1);
      assert.equal(logs.length, 1);
      assert.equal(logs[0].evt, "fatal.unhandled_rejection");
      assert.equal(String(logs[0].message).includes("sk-secret-abc"), false, "diagnostics leaked a secret");
    } finally {
      dispose();
    }
  });

  it("treats an uncaught exception as fatal and redacts the message", async () => {
    const { EventEmitter } = await import("node:events");
    const fakeProcess = new EventEmitter();
    const logs: Array<Record<string, unknown>> = [];
    const shutdowns: string[] = [];
    const dispose = installProcessGuards({
      shutdown: (reason) => {
        shutdowns.push(reason);
        return true;
      },
      log: (e) => logs.push(e),
      target: fakeProcess as unknown as Pick<NodeJS.Process, "on" | "off">
    });
    try {
      fakeProcess.emit("uncaughtException", new Error("boom with Bearer sk-abcdefghij123"));
      assert.deepEqual(shutdowns, ["uncaughtException"]);
      assert.equal(logs[0].evt, "fatal.uncaught_exception");
      assert.equal(String(logs[0].message).includes("sk-abcdefghij123"), false, "diagnostics leaked a secret");
    } finally {
      dispose();
    }
  });

  it("dispose removes the listeners (no leakage across suites)", async () => {
    const { EventEmitter } = await import("node:events");
    const fakeProcess = new EventEmitter();
    const target = fakeProcess as unknown as Pick<NodeJS.Process, "on" | "off">;
    const dispose = installProcessGuards({ shutdown: () => true, log: () => undefined, target });
    assert.equal(fakeProcess.listenerCount("unhandledRejection"), 1);
    assert.equal(fakeProcess.listenerCount("uncaughtException"), 1);
    dispose();
    assert.equal(fakeProcess.listenerCount("unhandledRejection"), 0);
    assert.equal(fakeProcess.listenerCount("uncaughtException"), 0);
  });
});

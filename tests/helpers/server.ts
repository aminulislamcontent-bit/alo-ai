import { spawn, type ChildProcess } from "child_process";
import crypto from "crypto";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";

export interface TestServer {
  baseUrl: string;
  adminToken: string;
  dataDir: string;
  /** Process exit code observed during stop() (null if killed by a signal). */
  getExitCode: () => number | null;
  stop: () => Promise<void>;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => (port ? resolve(port) : reject(new Error("no port"))));
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`server did not become healthy at ${baseUrl}`);
}

/**
 * Boots the production bundle with a throwaway data directory and a throwaway
 * admin token. Nothing here can touch the real gateway store, master key,
 * ledger or environment secrets.
 */
export async function startTestServer(overrides: Record<string, string> = {}): Promise<TestServer> {
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-it-"));
  // Model health stats persist across runs in tmp/ and would make later runs
  // fall back to a different provider (flaky "Missing provider API key"
  // failures). Every test server starts from a clean health slate.
  fs.rmSync(path.join(process.cwd(), "tmp", "model_stats.json"), { force: true });
  const adminToken = crypto.randomBytes(32).toString("hex");
  const child: ChildProcess = spawn(process.execPath, ["dist/server.cjs"], {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      PORT: String(port),
      ALO_ADMIN_TOKEN: adminToken,
      ALO_GATEWAY_DATA_DIR: dataDir,
      ALO_LOG_DIR: dataDir,
      // Deliberately no provider keys: the relay must not have ambient credentials.
      ALO_ALLOW_PRIVATE_UPSTREAM: "false",
      // Per-suite overrides (tests must opt in explicitly, e.g. loopback mocks).
      ...overrides
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  const logs: string[] = [];
  child.stdout?.on("data", (d) => logs.push(String(d)));
  child.stderr?.on("data", (d) => logs.push(String(d)));

  let observedExitCode: number | null = null;
  child.on("exit", (code) => {
    observedExitCode = code;
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseUrl);
  } catch (err) {
    child.kill("SIGKILL");
    throw new Error(`server failed to start:\n${logs.join("")}`);
  }

  return {
    baseUrl,
    adminToken,
    dataDir,
    getExitCode: () => observedExitCode,
    stop: async () => {
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          resolve(undefined);
        }, 5000);
        child.on("exit", () => {
          clearTimeout(timer);
          resolve(undefined);
        });
      });
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  };
}

export function adminHeaders(server: TestServer): Record<string, string> {
  return { "x-alo-admin-token": server.adminToken, "content-type": "application/json" };
}

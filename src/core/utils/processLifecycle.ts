import type { Server } from "http";
import { redactSecretsInText } from "../security/redact";

/**
 * Controlled process-level failure handling + graceful shutdown (Phase 2).
 *
 * Policy:
 *  - `unhandledRejection` / `uncaughtException` are logged as structured,
 *    redacted diagnostics and then treated as FATAL: the process initiates a
 *    graceful shutdown instead of silently continuing in an undefined state
 *    (and instead of the abrupt default abort with no diagnostics).
 *  - Shutdown drains in-flight requests: `server.close()` stops accepting new
 *    connections and waits for active ones; idle keep-alive sockets are kicked
 *    so close() can complete; a force-exit timer guarantees the process cannot
 *    hang forever on a stuck socket.
 *  - Re-entry is idempotent — a second signal/failure never double-closes.
 */

export type ExitFn = (code: number) => void;
export type LogFn = (event: Record<string, unknown>) => void;

const defaultLog: LogFn = (event) => {
  // One structured, machine-readable line; values already redacted by callers.
  console.error(JSON.stringify({ ts: new Date().toISOString(), ...event }));
};

export interface GracefulShutdownOptions {
  /** Hard deadline before the process force-exits (ms). Default 10s. */
  forceMs?: number;
  /** Injected for tests; defaults to process.exit. */
  exit?: ExitFn;
  log?: LogFn;
}

export interface GracefulShutdown {
  (reason: string, code?: number): boolean;
  /** True once shutdown has been initiated. */
  readonly shuttingDown: boolean;
}

export function createGracefulShutdown(
  server: Server,
  options: GracefulShutdownOptions = {}
): GracefulShutdown {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const log = options.log ?? defaultLog;
  const forceMs = options.forceMs ?? 10_000;
  let initiated = false;

  const shutdown = ((reason: string, code = 0): boolean => {
    if (initiated) return false;
    initiated = true;
    log({ evt: "shutdown.start", reason, pid: process.pid });

    const forceTimer = setTimeout(() => {
      log({ evt: "shutdown.force_exit", reason, forceMs });
      exit(code === 0 ? 1 : code);
    }, forceMs);
    forceTimer.unref?.();

    // Drop idle keep-alive sockets so close() only waits for active requests.
    // A socket that finishes its in-flight response becomes idle again, so the
    // kick is repeated on an interval until close() completes — otherwise a
    // lingering keep-alive connection would block the drain indefinitely.
    const withIdle = server as Server & { closeIdleConnections?: () => void };
    const kickIdle = () => {
      if (typeof withIdle.closeIdleConnections === "function") {
        withIdle.closeIdleConnections();
      }
    };
    kickIdle();
    const idleKick = setInterval(kickIdle, 100);
    idleKick.unref?.();

    server.close((err) => {
      clearTimeout(forceTimer);
      clearInterval(idleKick);
      if (err) {
        log({ evt: "shutdown.close_error", reason, error: redactSecretsInText(String(err.message || err)) });
      } else {
        log({ evt: "shutdown.drained", reason });
      }
      exit(code);
    });
    return true;
  }) as GracefulShutdown;

  Object.defineProperty(shutdown, "shuttingDown", { get: () => initiated });
  return shutdown;
}

export interface ProcessGuardOptions {
  shutdown: (reason: string, code?: number) => boolean;
  log?: LogFn;
  /**
   * Event target to attach to. Defaults to the real process; tests inject a
   * fake emitter so synthetic failures never reach the test runner itself.
   */
  target?: Pick<NodeJS.Process, "on" | "off">;
}

/**
 * Installs fatal-error handlers. Returns a disposer that removes them (tests).
 * After logging, the process is handed to `shutdown` with exit code 1 — the
 * supervisor (PM2/systemd) restarts it; nothing keeps running unsupervised.
 */
export function installProcessGuards(options: ProcessGuardOptions): () => void {
  const log = options.log ?? defaultLog;
  const target = options.target ?? process;

  const onRejection = (reason: unknown) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    const stack = reason instanceof Error ? reason.stack : undefined;
    log({
      evt: "fatal.unhandled_rejection",
      pid: process.pid,
      message: redactSecretsInText(message),
      stack: process.env.NODE_ENV === "production" ? undefined : redactSecretsInText(String(stack || ""))
    });
    options.shutdown("unhandledRejection", 1);
  };

  const onException = (err: Error) => {
    log({
      evt: "fatal.uncaught_exception",
      pid: process.pid,
      message: redactSecretsInText(String(err?.message || err)),
      stack: process.env.NODE_ENV === "production" ? undefined : redactSecretsInText(String(err?.stack || ""))
    });
    options.shutdown("uncaughtException", 1);
  };

  target.on("unhandledRejection", onRejection);
  target.on("uncaughtException", onException);

  return () => {
    target.off("unhandledRejection", onRejection);
    target.off("uncaughtException", onException);
  };
}

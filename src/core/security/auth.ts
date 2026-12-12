import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import { redactSecretsInText } from "./redact";

/**
 * Authentication for this application.
 *
 * Two credential classes exist and must never be confused:
 *
 *  - ADMIN token  (`ALO_ADMIN_TOKEN`): grants access to the control plane,
 *    workspace/file tooling and provider relay routes. When the variable is not
 *    configured the server fails closed for control routes in production and
 *    generates an ephemeral dev-only token (logged as a hint, never the value
 *    reused from the environment) so local development still works.
 *
 *  - ALO API keys (`alo-live-...`): grant scoped access to the public /v1
 *    OpenAI-compatible surface only. A key can never reach the control plane
 *    unless it carries the `admin` scope.
 */

const ADMIN_TOKEN_HEADER = "x-alo-admin-token";

let cachedDevToken: string | null = null;
let warned = false;

/** Constant-time comparison that tolerates differing lengths. */
function timingSafeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

export class AdminAuthNotConfiguredError extends Error {
  constructor() {
    super(
      "ALO_ADMIN_TOKEN is not configured. Admin routes fail closed in production. " +
        "Set ALO_ADMIN_TOKEN (openssl rand -hex 32) to enable the control plane."
    );
    this.name = "AdminAuthNotConfiguredError";
  }
}

export function getAdminToken(): string | null {
  const configured = process.env.ALO_ADMIN_TOKEN?.trim();
  if (configured && configured.length >= 16) return configured;
  if (configured && configured.length > 0 && configured.length < 16) {
    throw new AdminAuthNotConfiguredError();
  }
  if (process.env.NODE_ENV === "production") return null; // fail closed
  if (!cachedDevToken) {
    cachedDevToken = crypto.randomBytes(24).toString("hex");
  }
  if (!warned) {
    warned = true;
    console.warn(
      "[security] ALO_ADMIN_TOKEN is not set. Using an ephemeral development admin token for this process only.\n" +
        `[security] Dev admin token (this session): ${cachedDevToken}\n` +
        "[security] Set ALO_ADMIN_TOKEN to get a stable token. Production refuses to start control routes without it."
    );
  }
  return cachedDevToken;
}

export function isAdminAuthConfigured(): boolean {
  try {
    return Boolean(getAdminToken());
  } catch {
    return false;
  }
}

export function extractAdminToken(req: Request): string {
  const header = req.headers[ADMIN_TOKEN_HEADER];
  if (typeof header === "string" && header.trim()) return header.trim();
  const auth = req.headers.authorization;
  if (typeof auth === "string") {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match) return match[1].trim();
    return auth.trim();
  }
  return "";
}

export function verifyAdminToken(rawToken: string): boolean {
  let expected: string | null;
  try {
    expected = getAdminToken();
  } catch {
    return false;
  }
  if (!expected) return false;
  if (!rawToken) return false;
  return timingSafeEqual(rawToken, expected);
}

/**
 * For browser-console routes: accepts the admin token header OR a valid signed
 * session cookie. Set by server.ts, which owns the cookie format.
 */
let sessionValidator: ((req: Request) => boolean) | null = null;

export function registerSessionValidator(fn: (req: Request) => boolean) {
  sessionValidator = fn;
}

export function requireAdminOrSession(req: Request, res: Response, next: NextFunction) {
  if (sessionValidator && sessionValidator(req)) return next();
  if (verifyAdminToken(extractAdminToken(req))) return next();
  return requireAdmin(req, res, next);
}

/** Express middleware: 503 when unconfigured, 401 when the token is wrong. */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  let expected: string | null;
  try {
    expected = getAdminToken();
  } catch (err: any) {
    return res.status(503).json({
      success: false,
      error: err?.message || "Admin authentication is not configured."
    });
  }
  if (!expected) {
    return res.status(503).json({
      success: false,
      error:
        "Admin control plane is disabled: ALO_ADMIN_TOKEN is not configured. " +
        "Set it on the server to enable authenticated administration."
    });
  }
  if (!verifyAdminToken(extractAdminToken(req))) {
    return res.status(401).json({
      success: false,
      error: "Unauthorized: a valid admin token is required for this route."
    });
  }
  return next();
}

/** Attaches the authenticated actor for audit purposes. */
export function adminActor(req: Request): string {
  const raw = extractAdminToken(req);
  if (!raw) return "anonymous";
  return `admin:${crypto.createHash("sha256").update(raw).digest("hex").slice(0, 8)}`;
}

/** Conservative error body: never leaks stack traces or secrets to clients. */
export function publicError(err: unknown, fallback = "Internal server error"): string {
  if (process.env.NODE_ENV === "production") return fallback;
  const message = err instanceof Error ? err.message : String(err);
  return redactSecretsInText(message) || fallback;
}

/**
 * Content-Security-Policy builder (Phase 4).
 *
 * Production policy — least privilege:
 * - NO 'unsafe-eval' anywhere (Monaco's loader feature-detects eval and
 *   falls back to script-tag loading; editor.main/worker contain no eval).
 * - script-src limited to self + the specific Monaco CDN origin — no
 *   'unsafe-inline' (index.html ships only an external module script).
 * - connect-src 'self': every browser -> backend call uses relative /api and
 *   /v1 URLs (server-side relay); no direct browser calls to provider hosts.
 * - frame/object/base-uri/form-action locked down; frame-ancestors none.
 *
 * 'unsafe-inline' remains ONLY in style-src for React inline style
 * attributes (style injection is not script execution) and in dev script-src
 * where Vite/HMR needs it. Development policy is intentionally separate.
 */

const PROD_SCRIPT_ORIGINS = ["'self'", "https://cdn.jsdelivr.net"];
const FONT_ORIGINS = ["'self'", "data:", "https://fonts.gstatic.com"];
const STYLE_ORIGINS = ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"];

function join(directive: string, origins: string[]): string {
  return `${directive} ${origins.join(" ")}`;
}

export function buildCsp(mode: "production" | "development"): string {
  const img = join("img-src", ["'self'", "data:", "blob:", "https:"]);
  const media = join("media-src", ["'self'", "data:", "blob:"]);
  const font = join("font-src", FONT_ORIGINS);
  const style = join("style-src", STYLE_ORIGINS);
  const worker = join("worker-src", ["'self'", "blob:", "https://cdn.jsdelivr.net"]);
  const locked = [
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ];

  if (mode === "production") {
    return [
      "default-src 'self'",
      join("script-src", PROD_SCRIPT_ORIGINS),
      style,
      font,
      img,
      media,
      "connect-src 'self'",
      worker,
      ...locked
    ].join("; ");
  }

  // Development: Vite HMR (ws:), inline module preamble, eval-based tooling.
  return [
    "default-src 'self' data: blob: https: ws:",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https: blob:",
    style,
    font,
    img,
    media,
    "connect-src 'self' http: https: ws: wss:",
    worker,
    ...locked
  ].join("; ");
}

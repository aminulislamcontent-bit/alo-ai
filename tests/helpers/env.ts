import fs from "fs";
import os from "os";
import path from "path";

/**
 * Isolated gateway data directory for a test file.
 * Every suite gets its own directory so tests never touch the real store,
 * the real master key or the production ledger.
 */
export function useTempGatewayDataDir(prefix = "alo-test"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  process.env.ALO_GATEWAY_DATA_DIR = dir;
  process.env.NODE_ENV = process.env.NODE_ENV || "test";
  return dir;
}

export function testAdminToken(): string {
  const token = "test-admin-token-0123456789abcdef0123456789abcdef";
  process.env.ALO_ADMIN_TOKEN = token;
  return token;
}

export function resetEnv(): void {
  delete process.env.ALO_ADMIN_TOKEN;
  delete process.env.ALO_ALLOW_PRIVATE_UPSTREAM;
}

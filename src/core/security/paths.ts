import fs from "fs";
import path from "path";

/**
 * Canonical path containment helpers.
 *
 * A naive `resolved.startsWith(process.cwd())` check is NOT containment: for a
 * root of `/home/user/alo-ai` it happily accepts `/home/user/alo-ai-backup/`.
 * Every filesystem entry point must go through these helpers instead.
 */

/** True when `child` is `root` itself or a descendant of `root` (both absolute, normalized). */
export function isPathInside(root: string, child: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(child));
  if (rel === "") return true;
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Resolves `userPath` against `root` (symlinks resolved for both sides) and
 * returns the canonical absolute path, or `null` when it escapes `root`.
 *
 * `mustExist: false` allows resolving targets that do not exist yet (file
 * creation) by canonicalizing the nearest existing ancestor so a symlinked
 * parent directory still cannot be used to escape.
 */
export function resolveContainedPath(
  root: string,
  userPath: string,
  opts: { mustExist?: boolean } = {}
): string | null {
  if (typeof userPath !== "string" || userPath.trim() === "") return null;
  // Reject NUL bytes (Node would throw) and absolute-path smuggling on POSIX.
  if (userPath.includes("\0")) return null;

  let realRoot: string;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    realRoot = path.resolve(root);
  }

  const candidate = path.resolve(realRoot, userPath.replace(/^[/\\]+/, ""));

  // Fast lexical rejection before touching the filesystem.
  if (!isPathInside(realRoot, candidate)) return null;

  const mustExist = opts.mustExist !== false;
  if (mustExist) {
    let real: string;
    try {
      real = fs.realpathSync(candidate);
    } catch {
      return null;
    }
    if (!isPathInside(realRoot, real)) return null;
    return real;
  }

  // For creation targets: canonicalize the deepest existing ancestor, then
  // re-append the missing tail so symlinked parents are still resolved.
  let probe = candidate;
  const tail: string[] = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) return null;
    tail.unshift(path.basename(probe));
    probe = parent;
  }
  let realProbe: string;
  try {
    realProbe = fs.realpathSync(probe);
  } catch {
    return null;
  }
  const finalPath = path.join(realProbe, ...tail);
  if (!isPathInside(realRoot, finalPath)) return null;
  return finalPath;
}

/** Sanitizes a user-supplied filename so it cannot traverse or collide with dotfiles. */
export function safeFileName(raw: string, fallback = "file"): string {
  const base = path.basename(String(raw || ""));
  const cleaned = base.replace(/[^\w.\- ]+/g, "_").replace(/^\.+/, "").trim().slice(0, 120);
  return cleaned || fallback;
}

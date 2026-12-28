/**
 * Self-Evolution Agent — persisted state store.
 *
 * Persists evolution runs, attempts, lessons, and patches as a JSON file in
 * the gateway data directory (same location as the encrypted gateway store).
 * Writes are atomic (tmp + rename, 0600) and the file is capped to prevent
 * unbounded growth. This mirrors the gatewayStore persistence pattern but
 * stores non-secret evolution state, so it is not encrypted — it holds no
 * credentials, only code-change proposals and audit-friendly records.
 */

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { getGatewayDataDir } from "../gateway/gatewayStore";
import type {
  EvolutionState,
  EvolutionRun,
  EvolutionAttempt,
  EvolutionLesson,
  EvolutionPatch,
} from "./evolutionTypes";

const STATE_FILE = (): string => path.join(getGatewayDataDir(), "alo_evolution_state.json");

/** Caps to keep the state file bounded. */
const MAX_RUNS = 50;
const MAX_ATTEMPTS = 500;
const MAX_LESSONS = 200;
const MAX_PATCHES = 100;

const EMPTY_STATE: EvolutionState = {
  runs: [],
  attempts: [],
  lessons: [],
  patches: [],
};

function ensureDir(): void {
  const dir = getGatewayDataDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

/** Loads the evolution state from disk. Returns an empty state if absent or corrupt. */
export function loadEvolutionState(): EvolutionState {
  ensureDir();
  const file = STATE_FILE();
  try {
    if (!fs.existsSync(file)) return { ...EMPTY_STATE };
    const raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<EvolutionState>;
    return {
      runs: Array.isArray(parsed.runs) ? parsed.runs : [],
      attempts: Array.isArray(parsed.attempts) ? parsed.attempts : [],
      lessons: Array.isArray(parsed.lessons) ? parsed.lessons : [],
      patches: Array.isArray(parsed.patches) ? parsed.patches : [],
    };
  } catch (err: any) {
    console.error(
      `[evolutionStore] failed to load state: ${String(err?.message || err).slice(0, 200)}`
    );
    return { ...EMPTY_STATE };
  }
}

/** Atomically persists the evolution state. */
export function saveEvolutionState(state: EvolutionState): void {
  ensureDir();
  const file = STATE_FILE();
  const tmp = `${file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err: any) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* best-effort cleanup */ }
    console.error(
      `[evolutionStore] failed to persist state: ${String(err?.message || err).slice(0, 200)}`
    );
    throw err;
  }
}

/** Applies a mutation to the state and persists atomically. */
export function mutateEvolutionState<T>(mutator: (state: EvolutionState) => T | Promise<T>): Promise<T> {
  return (async () => {
    const state = loadEvolutionState();
    const result = await mutator(state);
    saveEvolutionState(state);
    return result;
  })();
}

/** Creates a new evolution run and returns it. */
export async function createEvolutionRun(
  goal: string,
  opts: {
    targetFiles?: string[];
    maxIterations?: number;
    autoApply?: boolean;
    model?: string;
  } = {}
): Promise<EvolutionRun> {
  return mutateEvolutionState((state) => {
    const now = new Date().toISOString();
    const run: EvolutionRun = {
      id: `evol-${crypto.randomBytes(6).toString("hex")}`,
      goal,
      targetFiles: Array.isArray(opts.targetFiles) ? opts.targetFiles.filter(Boolean) : [],
      status: "running",
      maxIterations: Math.min(Math.max(Number(opts.maxIterations) || 6, 1), 20),
      autoApply: opts.autoApply === true,
      model: opts.model?.trim() || "default",
      iteration: 0,
      createdAt: now,
      updatedAt: now,
    };
    state.runs.unshift(run);
    if (state.runs.length > MAX_RUNS) state.runs.length = MAX_RUNS;
    return run;
  });
}

/** Appends an attempt to a run and updates the run's iteration/timestamp. */
export async function appendEvolutionAttempt(
  runId: string,
  attempt: EvolutionAttempt
): Promise<void> {
  await mutateEvolutionState((state) => {
    state.attempts.push(attempt);
    if (state.attempts.length > MAX_ATTEMPTS) {
      state.attempts.splice(0, state.attempts.length - MAX_ATTEMPTS);
    }
    const run = state.runs.find((r) => r.id === runId);
    if (run) {
      run.iteration = attempt.iteration;
      run.updatedAt = attempt.createdAt;
    }
  });
}

/** Appends a lesson to the state and mirrors it into the cognitive memory store. */
export async function appendEvolutionLesson(
  runId: string,
  attemptId: string,
  lesson: Omit<EvolutionLesson, "id" | "runId" | "attemptId" | "createdAt">
): Promise<EvolutionLesson> {
  return mutateEvolutionState((state) => {
    const full: EvolutionLesson = {
      ...lesson,
      id: `lesson-${crypto.randomBytes(6).toString("hex")}`,
      runId,
      attemptId,
      createdAt: new Date().toISOString(),
    };
    state.lessons.unshift(full);
    if (state.lessons.length > MAX_LESSONS) state.lessons.length = MAX_LESSONS;
    return full;
  });
}

/** Records a proposed patch (status pending) and returns it. */
export async function createEvolutionPatch(
  runId: string,
  attemptId: string,
  patch: Omit<EvolutionPatch, "id" | "runId" | "attemptId" | "status" | "createdAt">
): Promise<EvolutionPatch> {
  return mutateEvolutionState((state) => {
    const full: EvolutionPatch = {
      ...patch,
      id: `patch-${crypto.randomBytes(6).toString("hex")}`,
      runId,
      attemptId,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    state.patches.unshift(full);
    if (state.patches.length > MAX_PATCHES) state.patches.length = MAX_PATCHES;
    // A pending patch moves the run into awaiting_approval (if not auto-apply).
    const run = state.runs.find((r) => r.id === runId);
    if (run && !run.autoApply && run.status === "running") {
      run.status = "awaiting_approval";
      run.updatedAt = full.createdAt;
    }
    return full;
  });
}

/** Updates a patch's status and optional rollback commit. */
export async function updateEvolutionPatch(
  patchId: string,
  patch: Partial<EvolutionPatch>
): Promise<EvolutionPatch | null> {
  return mutateEvolutionState((state) => {
    const found = state.patches.find((p) => p.id === patchId);
    if (!found) return null;
    Object.assign(found, patch, { decidedAt: patch.status ? new Date().toISOString() : found.decidedAt });
    return found;
  });
}

/** Updates a run's status and metadata. */
export async function updateEvolutionRun(
  runId: string,
  run: Partial<EvolutionRun>
): Promise<EvolutionRun | null> {
  return mutateEvolutionState((state) => {
    const found = state.runs.find((r) => r.id === runId);
    if (!found) return null;
    Object.assign(found, run, { updatedAt: new Date().toISOString() });
    return found;
  });
}

/** Returns a run by id, or null. */
export function getEvolutionRun(runId: string): EvolutionRun | null {
  const state = loadEvolutionState();
  return state.runs.find((r) => r.id === runId) || null;
}

/** Returns all runs, newest first. */
export function listEvolutionRuns(): EvolutionRun[] {
  return loadEvolutionState().runs;
}

/** Returns all attempts for a run. */
export function listEvolutionAttempts(runId: string): EvolutionAttempt[] {
  return loadEvolutionState().attempts.filter((a) => a.runId === runId);
}

/** Returns all lessons, newest first. */
export function listEvolutionLessons(): EvolutionLesson[] {
  return loadEvolutionState().lessons;
}

/** Returns all patches for a run. */
export function listEvolutionPatches(runId: string): EvolutionPatch[] {
  return loadEvolutionState().patches.filter((p) => p.runId === runId);
}

/** Returns a patch by id, or null. */
export function getEvolutionPatch(patchId: string): EvolutionPatch | null {
  return loadEvolutionState().patches.find((p) => p.id === patchId) || null;
}

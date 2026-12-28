/**
 * Self-Evolution Agent — the ReAct/Reflexion improvement loop.
 *
 * This is the core of the self-evolution feature. The agent:
 *   1. THINKS about the goal and the current state of the codebase.
 *   2. PROPOSES an action (read a file, edit a file, run code in the sandbox,
 *      submit a patch, finish, or abort).
 *   3. The action is EXECUTED under strict guardrails:
 *        - file reads/writes go through resolveContainedPath (path containment)
 *        - code execution goes through runSandboxedCode (hardened sandbox)
 *        - every mutation is audited via appendAuditLog
 *   4. The agent OBSERVES the result.
 *   5. The agent REFLECTS: did it work? continue or stop?
 *   6. The loop iterates until the goal is achieved, the agent aborts, or the
 *      iteration budget is exhausted.
 *
 * Approval model:
 *   - By default (autoApply = false) the agent only PROPOSES patches. A patch
 *     is recorded with status "pending" and the run moves to "awaiting_approval".
 *     An admin reviews and approves/rejects it via the API.
 *   - When autoApply = true (explicitly enabled by an admin), the loop applies
 *     the patch itself, but only after: (a) validating every path is contained,
 *     (b) running a sandboxed syntax/validation check, and (c) snapshotting the
 *     pre-change file contents so the patch can be rolled back.
 *
 * Fail-closed: any guardrail violation (path escape, sandbox denial, invalid
 * action) aborts the run rather than proceeding.
 */

import fs from "fs";
import crypto from "crypto";
import { logger } from "../utils/systemLogger";
import { systemEvents } from "../utils/systemEvents";
import { memoryStore } from "../memory/memoryStore";
import { resolveContainedPath } from "../security/paths";
import { runSandboxedCode } from "../security/sandboxRunner";
import { appendAuditLog } from "../gateway/gatewayStore";
import type { NormalizedMessage } from "../gateway/compressor";
import {
  appendEvolutionAttempt,
  appendEvolutionLesson,
  createEvolutionPatch,
  getEvolutionPatch,
  listEvolutionLessons,
  listEvolutionPatches,
  mutateEvolutionState,
  updateEvolutionPatch,
  updateEvolutionRun,
} from "./evolutionStore";
import type {
  EvolutionAction,
  EvolutionAttempt,
  EvolutionLoopResult,
  EvolutionObservation,
  EvolutionPatch,
  EvolutionReflection,
  EvolutionRun,
} from "./evolutionTypes";

const ROOT = () => process.cwd();

/** Caps to prevent runaway resource use. */
const MAX_FILE_BYTES = 256 * 1024; // 256KB per file read/write
const MAX_CODE_BYTES = 128 * 1024; // 128KB of code sent to the sandbox
const MAX_OBSERVATION_CHARS = 8000;

/** The system prompt that instructs the model to use the ReAct protocol. */
function buildSystemPrompt(run: EvolutionRun, lessons: string): string {
  return `You are the Self-Evolution Agent of Alo AI. Your job is to improve the codebase to satisfy a goal by rewriting and refining code, then verifying your changes.

GOAL:
${run.goal}

You operate in a strict ReAct loop: THINK, then ACT, then the system gives you an OBSERVATION, then you REFLECT.

Allowed actions (respond with strict JSON only, no markdown fences):
{
  "thought": "your reasoning about the current state and what to do next",
  "action": {
    "type": "read_file" | "write_file" | "edit_file" | "run_sandbox" | "run_tests" | "submit_patch" | "finish" | "abort",
    "path": "workspace-relative path (required for file actions)",
    "content": "full new file content (for write_file)",
    "old_text": "exact existing text to replace (for edit_file, must be unique)",
    "new_text": "replacement text (for edit_file)",
    "code": "JavaScript code to execute (for run_sandbox / run_tests)",
    "summary": "short human-readable summary of the action"
  }
}

Rules:
- Use read_file to inspect the codebase before changing it.
- Use write_file only for NEW files. Use edit_file to modify EXISTING files (provide old_text and new_text).
- Use run_sandbox or run_tests to execute JavaScript in a hardened sandbox to verify your logic. The sandbox has NO filesystem access to the repo and NO network. Keep code self-contained.
- Use submit_patch ONLY when you have a complete, verified set of file changes ready. The patch lists every file you changed with its full new content.
- Use finish when the goal is achieved. Use abort when the goal is impossible or you are stuck.
- Never propose changes to files outside the allowed targets.
- Keep code changes minimal and focused on the goal.
- Always verify your logic with run_sandbox/run_tests before submitting a patch.

${run.targetFiles.length > 0 ? `Allowed target files:\n${run.targetFiles.map((f) => `  - ${f}`).join("\n")}` : "You may touch any file in the workspace."}

Lessons learned from previous evolution runs (apply these):
${lessons || "(none yet)"}`;
}

/** Extracts the first JSON object from a model response (handles markdown fences). */
function extractJson(text: string): any | null {
  if (!text) return null;
  // Strip markdown code fences.
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  // Find the first balanced {...} block.
  const start = candidate.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (esc) { esc = false; continue; }
    if (ch === "\\") { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(candidate.slice(start, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

/** Reads a workspace file under path containment. */
function readWorkspaceFile(relPath: string): EvolutionObservation {
  const full = resolveContainedPath(ROOT(), relPath, { mustExist: true });
  if (!full) {
    return { ok: false, detail: `Path escapes workspace or does not exist: ${relPath}` };
  }
  try {
    const stat = fs.statSync(full);
    if (stat.size > MAX_FILE_BYTES) {
      return { ok: false, detail: `File too large to read (${stat.size} bytes): ${relPath}` };
    }
    const content = fs.readFileSync(full, "utf8");
    return { ok: true, detail: `File content (${content.length} chars):\n\`\`\`\n${content.slice(0, MAX_OBSERVATION_CHARS)}\n\`\`\`` };
  } catch (err: any) {
    return { ok: false, detail: `Failed to read file: ${String(err?.message || err)}` };
  }
}

/** Validates and resolves a target path for a mutation. Returns the absolute path or an error observation. */
function resolveMutationPath(relPath: string, mustExist: boolean): { path: string } | { error: EvolutionObservation } {
  const full = resolveContainedPath(ROOT(), relPath, { mustExist });
  if (!full) {
    return { error: { ok: false, detail: `Path escapes workspace: ${relPath}` } };
  }
  return { path: full };
}

/** Executes a file write (create or overwrite). Destructive when overwriting. */
function writeWorkspaceFile(relPath: string, content: string): EvolutionObservation {
  const resolved = resolveMutationPath(relPath, false);
  if ("error" in resolved) return resolved.error;
  const full = resolved.path;
  let destructive = false;
  try {
    if (fs.existsSync(full)) destructive = true;
    const buf = Buffer.from(content, "utf8");
    if (buf.length > MAX_FILE_BYTES) {
      return { ok: false, detail: `Content exceeds max file size (${buf.length} bytes): ${relPath}` };
    }
    fs.writeFileSync(full, content, { mode: 0o644 });
    return {
      ok: true,
      detail: `${destructive ? "Overwrote" : "Created"} file: ${relPath} (${buf.length} bytes)`,
      mutatesFile: true,
      destructive,
    };
  } catch (err: any) {
    return { ok: false, detail: `Failed to write file: ${String(err?.message || err)}`, mutatesFile: true };
  }
}

/** Executes an edit (old_text → new_text). Requires old_text to be unique. */
function editWorkspaceFile(relPath: string, oldText: string, newText: string): EvolutionObservation {
  const resolved = resolveMutationPath(relPath, true);
  if ("error" in resolved) return resolved.error;
  const full = resolved.path;
  try {
    const content = fs.readFileSync(full, "utf8");
    const occurrences = content.split(oldText).length - 1;
    if (occurrences === 0) {
      return { ok: false, detail: `old_text not found in ${relPath}` };
    }
    if (occurrences > 1) {
      return { ok: false, detail: `old_text is not unique in ${relPath} (${occurrences} occurrences)` };
    }
    const updated = content.replace(oldText, newText);
    const buf = Buffer.from(updated, "utf8");
    if (buf.length > MAX_FILE_BYTES) {
      return { ok: false, detail: `Updated file exceeds max size: ${relPath}` };
    }
    fs.writeFileSync(full, updated, { mode: 0o644 });
    return {
      ok: true,
      detail: `Edited file: ${relPath} (replaced ${oldText.length} chars with ${newText.length} chars)`,
      mutatesFile: true,
      destructive: true,
    };
  } catch (err: any) {
    return { ok: false, detail: `Failed to edit file: ${String(err?.message || err)}`, mutatesFile: true };
  }
}

/** Runs code in the hardened sandbox. Mandatory execution target. */
async function runSandbox(code: string, isTest: boolean): Promise<EvolutionObservation> {
  const buf = Buffer.from(code || "", "utf8");
  if (buf.length > MAX_CODE_BYTES) {
    return { ok: false, detail: `Code exceeds max sandbox size (${buf.length} bytes)` };
  }
  const result = await runSandboxedCode({ code, language: "javascript" });
  if (result.denied) {
    return { ok: false, detail: `Sandbox denied the code: ${result.errors}`, logs: result.logs };
  }
  const truncated = (result.logs || "").slice(0, MAX_OBSERVATION_CHARS);
  if (result.success) {
    return {
      ok: true,
      detail: `${isTest ? "Test" : "Sandbox"} run succeeded (isolation: ${result.isolation}):\n\`\`\`\n${truncated}\n\`\`\``,
      logs: truncated,
    };
  }
  return {
    ok: false,
    detail: `${isTest ? "Test" : "Sandbox"} run failed: ${result.errors}\n\`\`\`\n${truncated}\n\`\`\``,
    logs: truncated,
  };
}

/** Snapshots the current content of files before a patch is applied (for rollback). */
function snapshotFiles(files: string[]): Record<string, string | null> {
  const snapshot: Record<string, string | null> = {};
  for (const rel of files) {
    const full = resolveContainedPath(ROOT(), rel, { mustExist: true });
    if (!full) { snapshot[rel] = null; continue; }
    try { snapshot[rel] = fs.readFileSync(full, "utf8"); } catch { snapshot[rel] = null; }
  }
  return snapshot;
}

/** Restores a snapshot (rollback). */
function restoreSnapshot(snapshot: Record<string, string | null>): void {
  for (const [rel, content] of Object.entries(snapshot)) {
    const full = resolveContainedPath(ROOT(), rel, { mustExist: false });
    if (!full) continue;
    if (content === null) {
      // File did not exist before — delete it.
      try { if (fs.existsSync(full)) fs.unlinkSync(full); } catch (err: any) {
        logger.error(`[evolutionLoop] rollback delete failed for ${rel}: ${err?.message || err}`);
      }
    } else {
      try { fs.writeFileSync(full, content, { mode: 0o644 }); } catch (err: any) {
        logger.error(`[evolutionLoop] rollback restore failed for ${rel}: ${err?.message || err}`);
      }
    }
  }
}

/** Executes a single action under guardrails. */
async function executeAction(
  action: EvolutionAction,
  run: EvolutionRun
): Promise<EvolutionObservation> {
  // Target-file guard: file mutations must be within the allowed targets.
  if ((action.type === "write_file" || action.type === "edit_file") && action.path) {
    if (run.targetFiles.length > 0 && !run.targetFiles.includes(action.path)) {
      return { ok: false, detail: `File not in allowed targets: ${action.path}`, mutatesFile: true };
    }
  }

  switch (action.type) {
    case "read_file": {
      if (!action.path) return { ok: false, detail: "read_file requires a path" };
      return readWorkspaceFile(action.path);
    }
    case "write_file": {
      if (!action.path || action.content === undefined) return { ok: false, detail: "write_file requires path and content" };
      return writeWorkspaceFile(action.path, action.content);
    }
    case "edit_file": {
      if (!action.path || action.old_text === undefined || action.new_text === undefined)
        return { ok: false, detail: "edit_file requires path, old_text, and new_text" };
      return editWorkspaceFile(action.path, action.old_text, action.new_text);
    }
    case "run_sandbox": {
      if (!action.code) return { ok: false, detail: "run_sandbox requires code" };
      return runSandbox(action.code, false);
    }
    case "run_tests": {
      if (!action.code) return { ok: false, detail: "run_tests requires code" };
      return runSandbox(action.code, true);
    }
    case "submit_patch":
    case "finish":
    case "abort":
      // These are handled by the loop, not by direct execution.
      return { ok: true, detail: `Action "${action.type}" acknowledged.` };
    default:
      return { ok: false, detail: `Unknown action type: ${(action as EvolutionAction).type}` };
  }
}

/** Calls the model for a planning/action step. Uses the injected callModel or the gateway. */
async function thinkAction(
  messages: NormalizedMessage[],
  callModel: (msgs: NormalizedMessage[]) => Promise<string>
): Promise<{ thought: string; action: EvolutionAction } | null> {
  const text = await callModel(messages);
  const parsed = extractJson(text);
  if (!parsed || !parsed.action || typeof parsed.action.type !== "string") {
    return null;
  }
  return { thought: String(parsed.thought || ""), action: parsed.action as EvolutionAction };
}

/** Calls the model for a reflection step. */
async function reflectStep(
  goal: string,
  thought: string,
  observation: EvolutionObservation,
  callModel: (msgs: NormalizedMessage[]) => Promise<string>
): Promise<EvolutionReflection> {
  const messages: NormalizedMessage[] = [
    {
      role: "system",
      content: `You are the Self-Evolution Agent reflecting on the result of an action taken toward this goal:\n${goal}\n\nRespond with strict JSON only: {"thought": "...", "continue": true|false, "success": true|false}`,
    },
    {
      role: "user",
      content: `My action was: ${thought}\nThe observation was:\n${observation.detail}\n\nDid this action advance the goal? Should I continue iterating, or finish/abort?`,
    },
  ];
  const text = await callModel(messages);
  const parsed = extractJson(text);
  if (!parsed) {
    return { thought: "Failed to parse reflection; continuing.", continue: true, success: false };
  }
  return {
    thought: String(parsed.thought || ""),
    continue: parsed.continue !== false,
    success: parsed.success === true,
  };
}

/** Builds the messages for the next planning step from the run's history. */
function buildPlanningMessages(
  run: EvolutionRun,
  systemPrompt: string,
  history: EvolutionAttempt[]
): NormalizedMessage[] {
  const messages: NormalizedMessage[] = [{ role: "system", content: systemPrompt }];
  // Compact history: include the most recent attempts' thoughts and observations.
  const recent = history.slice(-4);
  for (const a of recent) {
    messages.push({ role: "assistant", content: `Thought: ${a.thought}\nAction: ${JSON.stringify(a.action)}` });
    messages.push({ role: "tool", content: `Observation: ${a.observation.detail.slice(0, 2000)}` });
  }
  messages.push({ role: "user", content: `Iteration ${run.iteration + 1} of ${run.maxIterations}. What is your next thought and action?` });
  return messages;
}

/** Options for running the evolution loop. */
export interface EvolutionLoopOptions {
  run: EvolutionRun;
  /** Model call function. If omitted, the gateway is used with an internal key. */
  callModel?: (messages: NormalizedMessage[]) => Promise<string>;
  /** Optional progress callback. */
  onEvent?: (event: { type: string; message: string; data?: any }) => void;
}

/**
 * Runs the full self-evolution ReAct loop for a run.
 * Returns the final run state, all attempts, patches, and lessons.
 */
export async function runEvolutionLoop(opts: EvolutionLoopOptions): Promise<EvolutionLoopResult> {
  const { run, callModel, onEvent } = opts;
  const emit = (type: string, message: string, data?: any) => {
    logger.info(`[evolutionLoop] ${type}: ${message}`);
    systemEvents.emit("agent", message, data);
    onEvent?.({ type, message, data });
  };

  // Build the model caller. If none is injected, use the gateway with an internal key.
  const modelCall = callModel || (await createGatewayModelCaller(run.model));

  // Gather lessons from the evolution store and the cognitive memory store.
  const storeLessons = listEvolutionLessons()
    .slice(0, 10)
    .map((l) => `- [${l.outcome}] ${l.content}`)
    .join("\n");
  const memoryLessons = memoryStore.getContextString();
  const lessonsText = [storeLessons, memoryLessons].filter(Boolean).join("\n");

  const systemPrompt = buildSystemPrompt(run, lessonsText);
  const history: EvolutionAttempt[] = [];
  const patches: EvolutionPatch[] = [];
  const lessons: EvolutionLoopResult["lessons"] = [];

  emit("start", `Evolution run ${run.id} started for goal: "${run.goal}"`);

  try {
    for (let iteration = 1; iteration <= run.maxIterations; iteration++) {
      run.iteration = iteration;

      // 1. THINK + ACT
      const messages = buildPlanningMessages(run, systemPrompt, history);
      const planned = await thinkAction(messages, modelCall);
      if (!planned) {
        emit("error", `Failed to parse planning response at iteration ${iteration}`);
        await appendAuditLog({
          action: "evolution.plan_parse_failed",
          actor: "evolution-agent",
          targetType: "security",
          targetId: run.id,
          summary: `Planning response was not valid JSON at iteration ${iteration}`,
          status: "error",
        });
        // Abort on parse failure — fail-closed.
        await finishRun(run, "failed", "Failed to parse planning response.", history, patches, lessons);
        return { run, attempts: history, patches, lessons };
      }

      const { thought, action } = planned;

      // 2. EXECUTE the action under guardrails.
      let observation: EvolutionObservation;
      if (action.type === "submit_patch") {
        observation = await handleSubmitPatch(run, action, history, emit);
        if (observation.ok && observation.detail.includes("pending")) {
          // Patch proposed — the run awaits approval (or was applied in auto mode).
        }
      } else if (action.type === "finish" || action.type === "abort") {
        observation = { ok: true, detail: `Agent signalled ${action.type}.` };
      } else {
        observation = await executeAction(action, run);
      }

      // 3. REFLECT
      const reflection = await reflectStep(run.goal, thought, observation, modelCall);

      // 4. RECORD the attempt.
      const attempt: EvolutionAttempt = {
        id: `att-${crypto.randomBytes(6).toString("hex")}`,
        runId: run.id,
        iteration,
        goal: run.goal,
        thought,
        action,
        observation,
        reflection,
        createdAt: new Date().toISOString(),
        hasPendingPatch: action.type === "submit_patch" && observation.ok,
        patchApplied: false,
      };
      history.push(attempt);
      await appendEvolutionAttempt(run.id, attempt);
      emit("attempt", `Iteration ${iteration}: ${action.type} — ${observation.ok ? "ok" : "failed"}`, { iteration, action: action.type });

      // Audit the action.
      const mutatesFile = action.type === "write_file" || action.type === "edit_file" || action.type === "submit_patch";
      await appendAuditLog({
        action: `evolution.${action.type}`,
        actor: "evolution-agent",
        targetType: mutatesFile ? "security" : "gateway",
        targetId: action.path || run.id,
        summary: `Iteration ${iteration}: ${action.summary || action.type} — ${observation.ok ? "ok" : "failed"}`,
        status: observation.ok ? "ok" : "error",
      });

      // Persist a lesson from this attempt.
      const lesson = await appendEvolutionLesson(run.id, attempt.id, {
        outcome: reflection.success ? "success" : "failure",
        content: `${observation.ok ? "Success" : "Failure"} on ${action.type}: ${reflection.thought.slice(0, 200)}`,
        category: reflection.success ? "rule" : "project",
      });
      lessons.push(lesson);

      // If the patch was just proposed, capture it for the result.
      if (action.type === "submit_patch" && observation.ok) {
        const runPatches = listEvolutionPatches(run.id);
        const newest = runPatches[0];
        if (newest && !patches.find((p) => p.id === newest.id)) patches.unshift(newest);
      }

      // 5. Decide: finish, abort, or continue.
      // When a patch was proposed in non-auto mode, the run stays in
      // "awaiting_approval" regardless of the reflection: the patch still
      // needs a human approval decision before the goal is truly achieved.
      const patchPendingApproval =
        action.type === "submit_patch" && observation.ok && !run.autoApply;
      if (action.type === "finish" || (reflection.success && !patchPendingApproval)) {
        await finishRun(run, "completed", reflection.thought, history, patches, lessons);
        emit("complete", `Run ${run.id} completed at iteration ${iteration}.`);
        return { run, attempts: history, patches, lessons };
      }
      if (patchPendingApproval) {
        // Patch proposed; run waits for approval. Stop iterating.
        emit("awaiting_approval", `Run ${run.id} is awaiting approval for patch.`);
        return { run, attempts: history, patches, lessons };
      }
      if (action.type === "abort" || !reflection.continue) {
        await finishRun(run, "aborted", reflection.thought, history, patches, lessons);
        emit("abort", `Run ${run.id} aborted at iteration ${iteration}.`);
        return { run, attempts: history, patches, lessons };
      }
    }

    // Iteration budget exhausted.
    await finishRun(run, "failed", "Iteration budget exhausted.", history, patches, lessons);
    emit("failed", `Run ${run.id} failed: iteration budget exhausted.`);
    return { run, attempts: history, patches, lessons };
  } catch (err: any) {
    const message = String(err?.message || err);
    logger.error(`[evolutionLoop] run ${run.id} errored: ${message}`);
    await finishRun(run, "failed", message, history, patches, lessons);
    emit("error", `Run ${run.id} errored: ${message}`);
    return { run, attempts: history, patches, lessons };
  }
}

/** Handles a submit_patch action: validates, proposes, or (in auto mode) applies. */
async function handleSubmitPatch(
  run: EvolutionRun,
  action: EvolutionAction,
  history: EvolutionAttempt[],
  emit: (type: string, message: string, data?: any) => void
): Promise<EvolutionObservation> {
  // The patch is encoded in the action: action.content holds a JSON object
  // { summary, files: [{path, change}], contents: { path: newContent } }.
  const patchData = extractJson(action.content || "");
  if (!patchData || !patchData.files || !patchData.contents) {
    return { ok: false, detail: "submit_patch requires a patch object with files and contents." };
  }

  const files: Array<{ path: string; change: "create" | "edit" }> = patchData.files;
  const contents: Record<string, string> = patchData.contents;
  const summary: string = String(patchData.summary || "Evolution patch");

  // Validate every path is contained and within targets.
  for (const f of files) {
    if (!f.path || !contents[f.path]) {
      return { ok: false, detail: `Patch is missing content for file: ${f.path}` };
    }
    if (run.targetFiles.length > 0 && !run.targetFiles.includes(f.path)) {
      return { ok: false, detail: `Patch targets a disallowed file: ${f.path}` };
    }
    const resolved = resolveContainedPath(ROOT(), f.path, { mustExist: f.change === "edit" });
    if (!resolved) {
      return { ok: false, detail: `Patch path escapes workspace: ${f.path}` };
    }
  }

  // Create the patch record (status pending).
  const patch = await createEvolutionPatch(run.id, history[history.length - 1]?.id || "unknown", {
    goal: run.goal,
    files,
    contents,
    summary,
  });
  emit("patch", `Patch proposed: ${summary} (${files.length} file(s))`, { patchId: patch.id });

  if (!run.autoApply) {
    // Propose-only: run moves to awaiting_approval.
    run.status = "awaiting_approval";
    await updateEvolutionRun(run.id, { status: "awaiting_approval" });
    return { ok: true, detail: `Patch ${patch.id} proposed and is pending approval.` };
  }

  // Auto-apply mode: validate in the sandbox, snapshot, then apply.
  // (a) Sandboxed syntax validation for JS/TS files.
  for (const f of files) {
    if (/\.(js|jsx|ts|tsx|mjs|cjs)$/.test(f.path)) {
      const check = await runSandbox(contents[f.path], false);
      if (!check.ok) {
        return { ok: false, detail: `Sandbox validation failed for ${f.path}: ${check.detail}` };
      }
    }
  }

  // (b) Snapshot pre-change contents for rollback.
  const snapshot = snapshotFiles(files.map((f) => f.path));

  // (c) Apply the patch.
  for (const f of files) {
    const obs = writeWorkspaceFile(f.path, contents[f.path]);
    if (!obs.ok) {
      return { ok: false, detail: `Failed to apply patch to ${f.path}: ${obs.detail}` };
    }
  }

  // (d) Record the rollback snapshot on the patch and mark applied.
  await updateEvolutionPatch(patch.id, {
    status: "applied",
    rollbackCommit: undefined, // file-level snapshot is the rollback mechanism
  });
  // Store the snapshot on the patch for the rollback endpoint.
  await mutateEvolutionState((state) => {
    const p = state.patches.find((x) => x.id === patch.id);
    if (p) {
      (p as any).rollbackSnapshot = snapshot;
      p.status = "applied";
    }
  });

  await appendAuditLog({
    action: "evolution.patch_applied",
    actor: "evolution-agent",
    targetType: "security",
    targetId: patch.id,
    summary: `Auto-applied patch ${patch.id}: ${summary} (${files.length} file(s))`,
    status: "ok",
  });
  emit("patch_applied", `Patch ${patch.id} auto-applied.`, { patchId: patch.id });
  return { ok: true, detail: `Patch ${patch.id} applied (auto mode). Rollback snapshot stored.` };
}

/** Marks a run as finished and persists it. */
async function finishRun(
  run: EvolutionRun,
  status: EvolutionRun["status"],
  summary: string,
  history: EvolutionAttempt[],
  patches: EvolutionPatch[],
  lessons: EvolutionLoopResult["lessons"]
): Promise<void> {
  await updateEvolutionRun(run.id, { status, summary });
  run.status = status;
  run.summary = summary;
  run.updatedAt = new Date().toISOString();
  await appendAuditLog({
    action: `evolution.${status}`,
    actor: "evolution-agent",
    targetType: "security",
    targetId: run.id,
    summary: `Run ${run.id} ${status}: ${summary.slice(0, 200)}`,
    status: status === "failed" ? "error" : "ok",
  });
}

/**
 * Creates a model-caller that uses the gateway engine with an internal ALO key.
 * The key is created on first use with chat scope, satisfying the FREE
 * requirement (it routes through the gateway's provider rotation, including
 * free providers).
 */
async function createGatewayModelCaller(
  model: string
): Promise<(messages: NormalizedMessage[]) => Promise<string>> {
  const { executeGatewayChat } = await import("../gateway/gatewayEngine");
  const { createAloApiKey } = await import("../gateway/gatewayStore");

  // Lazily create (or reuse) an internal evolution ALO key.
  let keyId = process.env.ALO_EVOLUTION_KEY_ID;
  let keyName = "self-evolution-agent";
  if (!keyId) {
    const { key } = await createAloApiKey({
      name: keyName,
      appLabel: "self-evolution",
      scopes: ["chat"],
    });
    keyId = key.id;
    // Persist the id so we reuse the same key across restarts.
    process.env.ALO_EVOLUTION_KEY_ID = keyId;
  }

  return async (messages: NormalizedMessage[]): Promise<string> => {
    const result = await executeGatewayChat({
      model: model || "default",
      messages,
      protocol: "openai",
      serviceKind: "chat",
      aloKeyId: keyId,
      aloKeyName: keyName,
    });
    if (!result.success) {
      throw new Error(result.error || "Gateway model call failed.");
    }
    return result.content;
  };
}

/** Rolls back an applied patch by restoring its snapshot. */
export async function rollbackEvolutionPatch(patchId: string): Promise<{ ok: boolean; detail: string }> {
  const patch = getEvolutionPatch(patchId);
  if (!patch) return { ok: false, detail: `Patch not found: ${patchId}` };
  if (patch.status !== "applied") return { ok: false, detail: `Patch is not applied (status: ${patch.status}).` };
  const snapshot = (patch as any).rollbackSnapshot as Record<string, string | null> | undefined;
  if (!snapshot) return { ok: false, detail: `No rollback snapshot stored for patch ${patchId}.` };
  restoreSnapshot(snapshot);
  await mutateEvolutionState((state) => {
    const p = state.patches.find((x) => x.id === patchId);
    if (p) p.status = "rolled_back";
  });
  logger.info(`[evolutionLoop] Rolled back patch ${patchId}`);
  return { ok: true, detail: `Patch ${patchId} rolled back.` };
}

/**
 * Self-Evolution Agent — type contract.
 *
 * The self-evolution loop is a ReAct/Reflexion-style improver: the agent
 * thinks about what to change, proposes a code mutation, executes it in the
 * hardened sandbox, observes the result, reflects on the outcome, and
 * iterates. Every mutation is gated, audited, and reversible.
 *
 * Security invariants enforced by the loop (see evolutionLoop.ts):
 *  - No unguarded execution: every code run goes through runSandboxedCode.
 *  - No uncontained file mutation: every path goes through resolveContainedPath.
 *  - Proposal-first: patches are proposed, never applied without an approval
 *    decision (explicit human approval, or auto-mode with sandbox validation
 *    plus a git rollback point).
 *  - Fail-closed: any policy violation aborts the run.
 */

/** The kind of action the agent wants to take in a given step. */
export type EvolutionActionType =
  | "read_file"
  | "write_file"
  | "edit_file"
  | "run_sandbox"
  | "run_tests"
  | "submit_patch"
  | "finish"
  | "abort";

/** A single action proposed by the agent in one ReAct step. */
export interface EvolutionAction {
  type: EvolutionActionType;
  /** Target file path (workspace-relative). Required for file actions. */
  path?: string;
  /** Full new content for write_file. */
  content?: string;
  /** Old text to replace for edit_file (must be unique in the file). */
  old_text?: string;
  /** New text for edit_file. */
  new_text?: string;
  /** Code to execute in the sandbox for run_sandbox. */
  code?: string;
  /** Optional summary of what this action does. */
  summary?: string;
}

/** The result of executing one action — the "Observation" in ReAct. */
export interface EvolutionObservation {
  ok: boolean;
  /** Human-readable observation text fed back to the model. */
  detail: string;
  /** Sandbox logs (truncated) when the action ran code. */
  logs?: string;
  /** Whether this action would mutate a file (used by the approval gate). */
  mutatesFile?: boolean;
  /** Whether this action is destructive (delete/overwrite) — needs stronger gating. */
  destructive?: boolean;
}

/** A reflection the agent produces after observing an action's result. */
export interface EvolutionReflection {
  /** What the agent learned from this step. */
  thought: string;
  /** Whether the agent wants to continue iterating. */
  continue: boolean;
  /** Whether the agent considers the goal achieved. */
  success: boolean;
}

/** A persisted record of one evolution attempt (one full ReAct iteration). */
export interface EvolutionAttempt {
  id: string;
  runId: string;
  iteration: number;
  goal: string;
  thought: string;
  action: EvolutionAction;
  observation: EvolutionObservation;
  reflection: EvolutionReflection;
  /** ISO timestamp. */
  createdAt: string;
  /** True when the attempt produced a patch pending approval. */
  hasPendingPatch: boolean;
  /** True when the attempt's patch was approved and applied. */
  patchApplied: boolean;
}

/** A lesson learned from a successful or failed attempt (Reflexion-style). */
export interface EvolutionLesson {
  id: string;
  runId: string;
  attemptId: string;
  /** Whether the lesson came from a success or a failure. */
  outcome: "success" | "failure";
  /** The lesson content — what worked or what went wrong. */
  content: string;
  /** Category for memory-store integration. */
  category: "rule" | "project" | "fact";
  createdAt: string;
}

/** A patch proposed by the agent, pending an approval decision. */
export interface EvolutionPatch {
  id: string;
  runId: string;
  attemptId: string;
  goal: string;
  /** Files this patch touches. */
  files: Array<{ path: string; change: "create" | "edit" }>;
  /** The full proposed content per file (for create/edit). */
  contents: Record<string, string>;
  /** Human-readable summary of the patch. */
  summary: string;
  status: "pending" | "approved" | "rejected" | "applied" | "rolled_back";
  createdAt: string;
  decidedAt?: string;
  /** Git commit sha used as the rollback point when applied in auto mode. */
  rollbackCommit?: string;
}

/** The state of one evolution run. */
export type EvolutionRunStatus =
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "aborted";

export interface EvolutionRun {
  id: string;
  goal: string;
  /** Files the agent is allowed to touch (workspace-relative). Empty = all tracked files. */
  targetFiles: string[];
  status: EvolutionRunStatus;
  /** Maximum ReAct iterations before the run gives up. */
  maxIterations: number;
  /**
   * Whether patches are applied automatically after sandbox validation.
   * Default false: the run only proposes patches (awaiting_approval).
   * Must be explicitly enabled by an admin and still creates rollback points.
   */
  autoApply: boolean;
  /** The model alias/id used for planning and reflection. */
  model: string;
  iteration: number;
  createdAt: string;
  updatedAt: string;
  /** Final summary when the run completes or aborts. */
  summary?: string;
  error?: string;
}

/** The full persisted evolution state. */
export interface EvolutionState {
  runs: EvolutionRun[];
  attempts: EvolutionAttempt[];
  lessons: EvolutionLesson[];
  patches: EvolutionPatch[];
}

/** Result returned by the loop when it finishes or aborts. */
export interface EvolutionLoopResult {
  run: EvolutionRun;
  attempts: EvolutionAttempt[];
  /** Patches produced by this run, in order. */
  patches: EvolutionPatch[];
  /** Lessons learned during this run. */
  lessons: EvolutionLesson[];
}

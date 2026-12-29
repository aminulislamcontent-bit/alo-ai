/**
 * Self-Evolution Agent — admin-gated API endpoints.
 *
 * All routes require admin or session auth (requireAdminOrSession), matching
 * the gating model of /api/swarm/run and /api/research/deep. The evolution
 * agent has super-admin-level capabilities (file mutation, sandbox execution,
 * gateway access), so every entry point is gated and every action is audited.
 *
 * Endpoints:
 *   POST /api/evolution/run       — start a new evolution run (async, returns run id)
 *   GET  /api/evolution/runs      — list all runs
 *   GET  /api/evolution/runs/:id  — get a run with its attempts
 *   POST /api/evolution/patches/:id/approve   — approve and apply a pending patch
 *   POST /api/evolution/patches/:id/reject    — reject a pending patch
 *   POST /api/evolution/patches/:id/rollback  — roll back an applied patch
 *   GET  /api/evolution/lessons   — list lessons learned
 */

import type { Express, Request, Response } from "express";
import { requireAdminOrSession, publicError } from "../security/auth";
import { logger } from "../utils/systemLogger";
import {
  createEvolutionRun,
  getEvolutionRun,
  listEvolutionRuns,
  listEvolutionAttempts,
  listEvolutionLessons,
  listEvolutionPatches,
  getEvolutionPatch,
  updateEvolutionPatch,
  updateEvolutionRun,
} from "./evolutionStore";
import { runEvolutionLoop, rollbackEvolutionPatch } from "./evolutionLoop";
import { appendAuditLog } from "../gateway/gatewayStore";

/** Registers the self-evolution endpoints on the Express app. */
export function registerEvolutionEndpoints(app: Express): void {
  // Start a new evolution run.
  app.post("/api/evolution/run", requireAdminOrSession, async (req: Request, res: Response) => {
    try {
      const { goal, targetFiles, maxIterations, autoApply, model } = req.body || {};
      if (!goal || typeof goal !== "string" || !goal.trim()) {
        return res.status(400).json({ success: false, error: "goal is required." });
      }

      const run = await createEvolutionRun(goal.trim(), {
        targetFiles: Array.isArray(targetFiles) ? targetFiles : undefined,
        maxIterations,
        autoApply: autoApply === true,
        model,
      });

      // Run the loop asynchronously; respond immediately with the run id.
      // The loop updates the run status as it progresses, so the client can poll.
      runEvolutionLoop({ run })
        .then((result) => {
          logger.info(`[evolution] Run ${run.id} finished with status ${result.run.status}`);
        })
        .catch((err: any) => {
          logger.error(`[evolution] Run ${run.id} loop error: ${err?.message || err}`);
        });

      return res.json({ success: true, runId: run.id, run });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: publicError(err) });
    }
  });

  // List all runs.
  app.get("/api/evolution/runs", requireAdminOrSession, (_req: Request, res: Response) => {
    return res.json({ success: true, runs: listEvolutionRuns() });
  });

  // Get a single run with its attempts.
  app.get("/api/evolution/runs/:id", requireAdminOrSession, (req: Request, res: Response) => {
    const run = getEvolutionRun(req.params.id);
    if (!run) {
      return res.status(404).json({ success: false, error: "Run not found." });
    }
    return res.json({
      success: true,
      run,
      attempts: listEvolutionAttempts(run.id),
      patches: listEvolutionPatches(run.id),
    });
  });

  // Approve and apply a pending patch.
  app.post("/api/evolution/patches/:id/approve", requireAdminOrSession, async (req: Request, res: Response) => {
    try {
      const patchId = req.params.id;
      const patch = getEvolutionPatch(patchId);
      if (!patch) {
        return res.status(404).json({ success: false, error: "Patch not found." });
      }
      if (patch.status !== "pending") {
        return res.status(400).json({ success: false, error: `Patch is not pending (status: ${patch.status}).` });
      }

      // Validate paths before applying.
      const { resolveContainedPath } = await import("../security/paths");
      const fs = await import("fs");
      const ROOT = process.cwd();
      for (const f of patch.files) {
        const resolved = resolveContainedPath(ROOT, f.path, { mustExist: f.change === "edit" });
        if (!resolved) {
          return res.status(400).json({ success: false, error: `Patch path escapes workspace: ${f.path}` });
        }
      }

      // Snapshot pre-change contents for rollback.
      const snapshot: Record<string, string | null> = {};
      for (const f of patch.files) {
        const full = resolveContainedPath(ROOT, f.path, { mustExist: true });
        if (!full) { snapshot[f.path] = null; continue; }
        try { snapshot[f.path] = fs.readFileSync(full, "utf8"); } catch { snapshot[f.path] = null; }
      }

      // Apply the patch.
      for (const f of patch.files) {
        const full = resolveContainedPath(ROOT, f.path, { mustExist: false });
        if (!full) {
          return res.status(400).json({ success: false, error: `Path escapes workspace: ${f.path}` });
        }
        fs.writeFileSync(full, patch.contents[f.path], { mode: 0o644 });
      }

      // Store the snapshot on the patch and mark applied.
      await import("./evolutionStore").then(({ mutateEvolutionState }) =>
        mutateEvolutionState((state) => {
          const p = state.patches.find((x) => x.id === patchId);
          if (p) {
            (p as any).rollbackSnapshot = snapshot;
            p.status = "applied";
          }
        })
      );

      // Update the parent run status.
      const run = getEvolutionRun(patch.runId);
      if (run && run.status === "awaiting_approval") {
        await updateEvolutionRun(run.id, { status: "completed", summary: "Patch approved and applied." });
      }

      await appendAuditLog({
        action: "evolution.patch_approved",
        actor: "admin",
        targetType: "security",
        targetId: patchId,
        summary: `Admin approved and applied patch ${patchId}: ${patch.summary}`,
        status: "ok",
      });

      return res.json({ success: true, patchId, status: "applied" });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: publicError(err) });
    }
  });

  // Reject a pending patch.
  app.post("/api/evolution/patches/:id/reject", requireAdminOrSession, async (req: Request, res: Response) => {
    try {
      const patchId = req.params.id;
      const patch = getEvolutionPatch(patchId);
      if (!patch) {
        return res.status(404).json({ success: false, error: "Patch not found." });
      }
      if (patch.status !== "pending") {
        return res.status(400).json({ success: false, error: `Patch is not pending (status: ${patch.status}).` });
      }

      await updateEvolutionPatch(patchId, { status: "rejected" });

      // Update the parent run.
      const run = getEvolutionRun(patch.runId);
      if (run && run.status === "awaiting_approval") {
        await updateEvolutionRun(run.id, { status: "completed", summary: "Patch rejected by admin." });
      }

      await appendAuditLog({
        action: "evolution.patch_rejected",
        actor: "admin",
        targetType: "security",
        targetId: patchId,
        summary: `Admin rejected patch ${patchId}: ${patch.summary}`,
        status: "ok",
      });

      return res.json({ success: true, patchId, status: "rejected" });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: publicError(err) });
    }
  });

  // Roll back an applied patch.
  app.post("/api/evolution/patches/:id/rollback", requireAdminOrSession, async (req: Request, res: Response) => {
    try {
      const result = await rollbackEvolutionPatch(req.params.id);
      if (!result.ok) {
        return res.status(400).json({ success: false, error: result.detail });
      }
      await appendAuditLog({
        action: "evolution.patch_rollback",
        actor: "admin",
        targetType: "security",
        targetId: req.params.id,
        summary: `Admin rolled back patch ${req.params.id}`,
        status: "ok",
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: publicError(err) });
    }
  });

  // List lessons learned.
  app.get("/api/evolution/lessons", requireAdminOrSession, (_req: Request, res: Response) => {
    return res.json({ success: true, lessons: listEvolutionLessons() });
  });
}

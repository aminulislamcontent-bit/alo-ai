/**
 * Self-Evolution Agent — unit tests.
 *
 * Covers the evolution store, the ReAct loop with a mock model caller,
 * path-containment guardrails on file mutations, the approval gate
 * (propose-only by default), sandbox-executed code actions, and rollback.
 *
 * These tests use a mock callModel so no real LLM/gateway is needed. The
 * sandbox runner is the real one (it is the mandatory execution target),
 * so code-action tests exercise the actual hardened sandbox.
 */

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import type { NormalizedMessage } from "../../src/core/gateway/compressor";
import type { EvolutionAction } from "../../src/core/agents/evolutionTypes";

// Point the gateway data dir at a throwaway location before importing modules
// that read it at call time (evolutionStore uses getGatewayDataDir lazily).
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "alo-evol-"));
process.env.ALO_GATEWAY_DATA_DIR = TMP_DIR;

// Import after env is set.
const {
  createEvolutionRun,
  getEvolutionRun,
  listEvolutionRuns,
  listEvolutionAttempts,
  listEvolutionPatches,
  getEvolutionPatch,
} = await import("../../src/core/agents/evolutionStore");
const { runEvolutionLoop, rollbackEvolutionPatch } = await import(
  "../../src/core/agents/evolutionLoop"
);

/** A scripted model caller: returns a queue of responses. */
function scriptedCaller(responses: Array<string | ((msgs: NormalizedMessage[]) => string)>) {
  let idx = 0;
  return async (msgs: NormalizedMessage[]): Promise<string> => {
    const r = responses[Math.min(idx, responses.length - 1)];
    idx++;
    return typeof r === "function" ? (r as Function)(msgs) : r;
  };
}

/** Builds a JSON planning response. */
function planResponse(thought: string, action: EvolutionAction): string {
  return JSON.stringify({ thought, action });
}

/** Builds a JSON reflection response. */
function reflectResponse(thought: string, continueIt: boolean, success: boolean): string {
  return JSON.stringify({ thought, continue: continueIt, success });
}

/** A minimal run for testing. */
async function makeRun(goal: string, opts: { autoApply?: boolean; maxIterations?: number } = {}) {
  return createEvolutionRun(goal, {
    targetFiles: [],
    autoApply: opts.autoApply,
    maxIterations: opts.maxIterations ?? 6,
    model: "test-model",
  });
}

after(() => {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

describe("evolutionStore", () => {
  it("creates and retrieves runs", async () => {
    const run = await makeRun("improve auth");
    assert.ok(run.id);
    assert.equal(run.goal, "improve auth");
    assert.equal(run.status, "running");
    assert.equal(run.autoApply, false);

    const fetched = getEvolutionRun(run.id);
    assert.ok(fetched);
    assert.equal(fetched!.id, run.id);
    assert.ok(listEvolutionRuns().some((r) => r.id === run.id));
  });

  it("records attempts, lessons, and patches", async () => {
    const run = await makeRun("test persistence");
    // The loop will append these; here we just verify the run exists and
    // the listers return arrays.
    assert.deepEqual(listEvolutionAttempts(run.id), []);
    assert.deepEqual(listEvolutionPatches(run.id), []);
  });
});

describe("evolutionLoop — ReAct with mock model", () => {
  it("runs a read_file → finish sequence and completes", async () => {
    // Create a temp file in the workspace to read.
    const tmpFile = path.join(process.cwd(), "tmp_evolution_test_file.txt");
    fs.writeFileSync(tmpFile, "hello evolution");

    try {
      const run = await makeRun("read a file and finish");
      const caller = scriptedCaller([
        // Iteration 1: read the file.
        planResponse("I need to read the test file.", {
          type: "read_file",
          path: "tmp_evolution_test_file.txt",
          summary: "read test file",
        }),
        reflectResponse("Read succeeded, goal achieved.", false, true),
      ]);

      const result = await runEvolutionLoop({ run, callModel: caller });
      assert.equal(result.run.status, "completed");
      assert.equal(result.attempts.length, 1);
      assert.equal(result.attempts[0].action.type, "read_file");
      assert.match(result.attempts[0].observation.detail, /hello evolution/);
      assert.equal(result.lessons.length, 1);
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });

  it("executes code in the sandbox via run_sandbox", async () => {
    const run = await makeRun("verify arithmetic in sandbox");
    const caller = scriptedCaller([
      planResponse("I'll verify 6*7 in the sandbox.", {
        type: "run_sandbox",
        code: "console.log(6 * 7)",
        summary: "verify arithmetic",
      }),
      reflectResponse("Sandbox confirmed 42. Goal achieved.", false, true),
    ]);

    const result = await runEvolutionLoop({ run, callModel: caller });
    assert.equal(result.run.status, "completed");
    assert.equal(result.attempts[0].action.type, "run_sandbox");
    assert.match(result.attempts[0].observation.detail, /42/);
  });

  it("aborts when the model signals abort", async () => {
    const run = await makeRun("impossible goal");
    const caller = scriptedCaller([
      planResponse("This goal is impossible.", {
        type: "abort",
        summary: "aborting",
      }),
    ]);

    const result = await runEvolutionLoop({ run, callModel: caller });
    assert.equal(result.run.status, "aborted");
    assert.equal(result.attempts[0].action.type, "abort");
  });

  it("fails closed when the planning response is not valid JSON", async () => {
    const run = await makeRun("bad model output");
    const caller = scriptedCaller(["not json at all"]);

    const result = await runEvolutionLoop({ run, callModel: caller });
    assert.equal(result.run.status, "failed");
    assert.match(result.run.error || result.run.summary || "", /parse|failed/i);
  });

  it("stops after maxIterations and marks failed", async () => {
    const run = await makeRun("never finishes", { maxIterations: 2 });
    // Always return a read action that reflects "continue, not success".
    const caller = scriptedCaller([
      (msgs) => {
        // Alternate between plan and reflect by checking the last message role.
        const last = msgs[msgs.length - 1];
        if (last.role === "user" && last.content.includes("next thought")) {
          return planResponse("keep reading", { type: "read_file", path: "package.json" });
        }
        return reflectResponse("not yet", true, false);
      },
    ]);

    const result = await runEvolutionLoop({ run, callModel: caller });
    assert.equal(result.run.status, "failed");
    assert.equal(result.attempts.length, 2);
  });
});

describe("evolutionLoop — guardrails", () => {
  it("rejects file mutations outside allowed targets", async () => {
    const run = await makeRun("edit a disallowed file", {
      // Only allow package.json; try to edit server.ts.
    });
    run.targetFiles = ["package.json"];

    const caller = scriptedCaller([
      planResponse("I'll edit server.ts.", {
        type: "edit_file",
        path: "server.ts",
        old_text: "x",
        new_text: "y",
        summary: "edit server.ts",
      }),
      reflectResponse("Blocked. I'll stop.", false, false),
    ]);

    const result = await runEvolutionLoop({ run, callModel: caller });
    const obs = result.attempts[0].observation;
    assert.equal(obs.ok, false);
    assert.match(obs.detail, /not in allowed targets/);
  });

  it("rejects path escapes on file writes", async () => {
    const run = await makeRun("escape attempt");
    const caller = scriptedCaller([
      planResponse("I'll write outside the workspace.", {
        type: "write_file",
        path: "../../../etc/evil.txt",
        content: "pwned",
        summary: "escape",
      }),
      reflectResponse("Blocked. Stopping.", false, false),
    ]);

    const result = await runEvolutionLoop({ run, callModel: caller });
    const obs = result.attempts[0].observation;
    assert.equal(obs.ok, false);
    assert.match(obs.detail, /escapes workspace/);
  });

  it("rejects edit_file when old_text is not unique", async () => {
    const tmpFile = path.join(process.cwd(), "tmp_evolution_dup.txt");
    fs.writeFileSync(tmpFile, "repeat repeat repeat");
    try {
      const run = await makeRun("duplicate old_text");
      const caller = scriptedCaller([
        planResponse("I'll edit with non-unique old_text.", {
          type: "edit_file",
          path: "tmp_evolution_dup.txt",
          old_text: "repeat",
          new_text: "unique",
          summary: "edit",
        }),
        reflectResponse("Blocked. Stopping.", false, false),
      ]);

      const result = await runEvolutionLoop({ run, callModel: caller });
      const obs = result.attempts[0].observation;
      assert.equal(obs.ok, false);
      assert.match(obs.detail, /not unique/);
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });
});

describe("evolutionLoop — approval gate", () => {
  it("proposes a patch (pending) in non-auto mode without applying it", async () => {
    const tmpFile = path.join(process.cwd(), "tmp_evolution_patch.txt");
    fs.writeFileSync(tmpFile, "old content");
    try {
      const run = await makeRun("propose a patch");
      const patchJson = JSON.stringify({
        summary: "update test file",
        files: [{ path: "tmp_evolution_patch.txt", change: "edit" }],
        contents: { "tmp_evolution_patch.txt": "new content" },
      });
      const caller = scriptedCaller([
        planResponse("I have a verified patch.", {
          type: "submit_patch",
          content: patchJson,
          summary: "submit patch",
        }),
        reflectResponse("Patch proposed. Waiting for approval.", false, true),
      ]);

      const result = await runEvolutionLoop({ run, callModel: caller });
      assert.equal(result.patches.length, 1);
      const patch = result.patches[0];
      assert.equal(patch.status, "pending");
      // The file should NOT have been modified (propose-only).
      assert.equal(fs.readFileSync(tmpFile, "utf8"), "old content");
      // The run should be awaiting approval.
      assert.equal(result.run.status, "awaiting_approval");
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });

  it("applies a patch in auto mode after sandbox validation, with rollback", async () => {
    const tmpFile = path.join(process.cwd(), "tmp_evolution_auto.ts");
    fs.writeFileSync(tmpFile, "export const x = 1;\n");
    try {
      const run = await makeRun("auto-apply a patch", { autoApply: true });
      const newContent = "export const x = 2;\n";
      const patchJson = JSON.stringify({
        summary: "bump constant",
        files: [{ path: "tmp_evolution_auto.ts", change: "edit" }],
        contents: { "tmp_evolution_auto.ts": newContent },
      });
      const caller = scriptedCaller([
        planResponse("I have a verified patch.", {
          type: "submit_patch",
          content: patchJson,
          summary: "submit patch",
        }),
        reflectResponse("Patch applied. Goal achieved.", false, true),
      ]);

      const result = await runEvolutionLoop({ run, callModel: caller });
      assert.equal(result.patches.length, 1);
      const patch = result.patches[0];
      assert.equal(patch.status, "applied");
      // The file should have been modified.
      assert.equal(fs.readFileSync(tmpFile, "utf8"), newContent);

      // Rollback should restore the original.
      const rollback = await rollbackEvolutionPatch(patch.id);
      assert.equal(rollback.ok, true);
      assert.equal(fs.readFileSync(tmpFile, "utf8"), "export const x = 1;\n");
      const after = getEvolutionPatch(patch.id);
      assert.equal(after!.status, "rolled_back");
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });

  it("rejects auto-apply of a patch targeting a disallowed file", async () => {
    const run = await makeRun("auto-apply disallowed", { autoApply: true });
    run.targetFiles = ["allowed.txt"];
    const patchJson = JSON.stringify({
      summary: "bad patch",
      files: [{ path: "server.ts", change: "edit" }],
      contents: { "server.ts": "x" },
    });
    const caller = scriptedCaller([
      planResponse("I'll patch server.ts.", {
        type: "submit_patch",
        content: patchJson,
        summary: "submit",
      }),
      reflectResponse("Blocked. Stopping.", false, false),
    ]);

    const result = await runEvolutionLoop({ run, callModel: caller });
    const obs = result.attempts[0].observation;
    assert.equal(obs.ok, false);
    assert.match(obs.detail, /disallowed file/);
  });
});

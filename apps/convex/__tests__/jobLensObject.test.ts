/**
 * The job lens carries by the workspace object's word (`ws.facts.rows`, ask `jobs`; SUPA-93). An object that cannot
 * answer refuses the operation as a retryable conflict.
 *
 * SABOTAGE (temporary local edits, reverted): make `objectCarry` return the paths unchanged when the object does not
 * answer → the refusal cases and the barrier case fail; skip `jobPath` and return the paths as asked → "carried by the
 * object's word" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { JOBS_NOT_SERVED, objectCarry } from "../functions/lib/filesFns/jobLens";
import { copyTree } from "./fixtures.helpers";
import { putOnObject } from "./treeCopyStop.helpers";
import { fixture, type Fixture } from "./website.helpers";

afterEach(() => vi.unstubAllGlobals());

const NO_JOB = { inbox: null, projects: null, areas: null, resources: null, archive: null, clients: null, teams: null, products: null, website: null, meetings: null, tex: null, data: null, bots: null };

async function legacyInbox(): Promise<Fixture> {
  const f = await fixture();
  f.backend.seed("0-inbox/memories/old.md", "# Old\n");
  await copyTree(f.t, f.workspaceId);
  return f;
}

describe("the lens carries by the object's word", () => {
  const ws = "ws_jobs" as never;
  const ctx = {} as ActionCtx;

  test("carried by the object's word: a renamed Inbox, a real root left alone, other paths untouched", async () => {
    const asked: unknown[] = [];
    const rows = async (request: unknown) => {
      asked.push(request);
      return { served: true, jobs: { ...NO_JOB, inbox: "Capture", projects: "projects" }, roots: ["Capture", "projects"] };
    };
    const out = await objectCarry(ctx, ws, ["inbox/memories/a.md", "inbox", "projects/plan.md", "notes/a.md"], async () => rows);
    expect(out).toEqual(["Capture/memories/a.md", "Capture", "projects/plan.md", "notes/a.md"]);
    expect(asked).toEqual([{ ask: "jobs" }]);
  });

  test("an object that does not serve the ask refuses, never carrying by the stale copy", async () => {
    await expect(objectCarry(ctx, ws, ["inbox/a.md"], async () => async () => ({ served: false }))).rejects.toMatchObject({ code: "CONFLICT", message: JOBS_NOT_SERVED });
  });

  test("an object that fails refuses", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const rows = async () => {
      throw new Error("unreachable");
    };
    await expect(objectCarry(ctx, ws, ["inbox/a.md"], async () => rows)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  test("no door to the object refuses", async () => {
    await expect(objectCarry(ctx, ws, ["inbox/a.md"], async () => null)).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("the barrier", { timeout: 60_000 }, () => {
  test("the barrier refuses a write by a job's name while the object cannot answer, and lands nothing in 0-inbox", async () => {
    const f = await legacyInbox();
    await putOnObject(f.t, f.workspaceId);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const write = f.t.action(internal.functions.files.runFileOperation, {
      workspaceId: f.workspaceId,
      scope: "private",
      operation: { kind: "write", path: "inbox/memories/new.md", text: "# New\n" },
    } as never);
    await expect(write).rejects.toThrow(JOBS_NOT_SERVED);
  });
});

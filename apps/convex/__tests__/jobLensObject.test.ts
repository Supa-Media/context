/**
 * The job lens once Convex's copy of the tree has stopped (SUPA-93, order step 5 in
 * `projects/off-convex/server-readers.md`): `jobPaths.carry` reads that copy, so for a workspace on its object whose
 * copy has stopped (`copyStale`) it carries nothing and says so, and the lens carries by the object's word
 * (`ws.facts.rows`, ask `jobs`). An object that cannot answer refuses the operation as a retryable conflict rather than
 * carry by the stale copy. With the flag off, or the workspace not on its object, nothing changes.
 *
 * SABOTAGE (temporary local edits, reverted): drop the `copyStale` check in `jobPaths.carry` → "stopped" and "the
 * barrier refuses" fail; make `objectCarry` return the paths unchanged when the object does not answer → the three
 * refusal cases and the barrier case fail; skip `jobPath` and return the paths as asked → "carried by the object's word" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { JOBS_NOT_SERVED, objectCarry } from "../functions/lib/filesFns/jobLens";
import { copyTree } from "./fixtures.helpers";
import { putOnObject, stopTreeCopy } from "./treeCopyStop.helpers";
import { fixture, type Fixture } from "./website.helpers";

afterEach(() => vi.unstubAllGlobals());

const NO_JOB = { inbox: null, projects: null, areas: null, resources: null, archive: null, clients: null, teams: null, products: null, website: null, meetings: null, tex: null, data: null, bots: null };

async function legacyInbox(): Promise<Fixture> {
  const f = await fixture();
  f.backend.seed("0-inbox/memories/old.md", "# Old\n");
  await copyTree(f.t, f.workspaceId);
  return f;
}

const carry = (f: Fixture, paths: string[]) => f.t.query(internal.functions.jobPaths.carry, { workspaceId: f.workspaceId, paths });

describe("jobPaths.carry reads the copy only while it is kept", { timeout: 60_000 }, () => {
  test("flag off, or not on the object: carried by the copy as before", async () => {
    const f = await legacyInbox();
    await putOnObject(f.t, f.workspaceId);
    expect(await carry(f, ["inbox/memories/a.md"])).toEqual(["0-inbox/memories/a.md"]);
    const g = await legacyInbox();
    await stopTreeCopy(g.t);
    expect(await carry(g, ["inbox/memories/a.md"])).toEqual(["0-inbox/memories/a.md"]);
  });

  test("stopped: on its object with the copy stopped, it carries nothing and says so", async () => {
    const f = await legacyInbox();
    await putOnObject(f.t, f.workspaceId);
    await stopTreeCopy(f.t);
    expect(await carry(f, ["inbox/memories/a.md"])).toEqual({ stopped: true });
  });
});

describe("the lens carries by the object's word", () => {
  const ctx = {} as ActionCtx;
  const ws = "ws_jobs" as never;

  test("carried by the object's word: a renamed Inbox, a real root left alone, other paths untouched", async () => {
    const asked: unknown[] = [];
    const client = {
      factRows: async (request: unknown) => {
        asked.push(request);
        return { served: true, jobs: { ...NO_JOB, inbox: "Capture", projects: "projects" }, roots: ["Capture", "projects"] };
      },
    };
    const out = await objectCarry(ctx, ws, ["inbox/memories/a.md", "inbox", "projects/plan.md", "notes/a.md"], client as never);
    expect(out).toEqual(["Capture/memories/a.md", "Capture", "projects/plan.md", "notes/a.md"]);
    expect(asked).toEqual([{ ask: "jobs" }]);
  });

  test("an object that does not serve the ask refuses, never carrying by the stale copy", async () => {
    const client = { factRows: async () => ({ served: false }) };
    await expect(objectCarry(ctx, ws, ["inbox/a.md"], client as never)).rejects.toMatchObject({ code: "CONFLICT", message: JOBS_NOT_SERVED });
  });

  test("an object that fails refuses", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const client = {
      factRows: async () => {
        throw new Error("unreachable");
      },
    };
    await expect(objectCarry(ctx, ws, ["inbox/a.md"], client as never)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  test("no door to the object refuses", async () => {
    await expect(objectCarry(ctx, ws, ["inbox/a.md"], null)).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("the barrier", { timeout: 60_000 }, () => {
  test("the barrier refuses a write by a job's name while the object cannot answer, and lands nothing in 0-inbox", async () => {
    const f = await legacyInbox();
    await putOnObject(f.t, f.workspaceId);
    await stopTreeCopy(f.t);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const write = f.t.action(internal.functions.files.runFileOperation, {
      workspaceId: f.workspaceId,
      scope: "private",
      operation: { kind: "write", path: "inbox/memories/new.md", text: "# New\n" },
    } as never);
    await expect(write).rejects.toThrow(JOBS_NOT_SERVED);
  });
});

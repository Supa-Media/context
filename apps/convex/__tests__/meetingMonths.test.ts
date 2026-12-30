import { keyedFixture, rowOf, NOTE_ID } from "./nodes/keyedFixture.helpers";
import { insertFolder } from "../functions/lib/nodes/rowMove";

import { test, expect } from "vitest";
import { internal } from "../_generated/api";
import { createUser, createWorkspace, setupTest } from "./fixtures.helpers";

test.each(["shared", "chosen", "private"] as const)("meeting migration respects %s workspace", async scenario => {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "atlas", { kind: scenario === "shared" ? "shared" : "personal" });
  if (scenario === "chosen") await t.run(ctx => ctx.db.patch(workspaceId, { meetingsFolder: "my-notes" }));
  const result = await t.action(internal.functions.folderNumbers.run, { meetingMonths: true, dryRun: false });
  if (!("review" in result)) throw new Error("Expected meeting migration counts");
  expect(result.failed).toBe(0);
  expect(result.skipped).toBe(scenario === "private" ? 0 : 1);
  expect(result.review).toBe(scenario === "private" ? 1 : 0); // unprovisioned
  expect((await t.run(ctx => ctx.db.get(workspaceId)))?.meetingsFolder).toBe(scenario === "chosen" ? "my-notes" : undefined);
});

test("a private keyed workspace keeps ids through multiple batches and reruns", async () => {
  const f = await keyedFixture();
  const workspaceId = f.ws;
  await f.t.run(async ctx => {
    await ctx.db.patch(workspaceId, { kind: "personal" });
    const copy = await ctx.db.query("noteIdCopies").first();
    await ctx.db.patch(copy!._id, { keyedDoneAt: 1 });
    const inbox = await insertFolder(ctx, workspaceId, "inbox", undefined, 1);
    const parentId = await insertFolder(ctx, workspaceId, "inbox/meetings", inbox, 1);
    for (let i = 0; i < 5; i++) {
      const name = "2026-10-03-test-ffmt0td" + i + ".md";
      const noteId = NOTE_ID(i + 101);
      await ctx.db.insert("nodes", { workspaceId, noteId, path: "inbox/meetings/" + name,
        name, parentId, kind: "file", etag: "v1", observedAt: 1, storageKey: "notes/" + noteId + ".md" });
    }
  });
  const run = (dryRun: boolean) => f.t.action(internal.functions.folderNumbers.run, { meetingMonths: true, dryRun });
  expect(await run(true)).toMatchObject({ files: 5, changed: 1 });
  expect((await f.t.run(ctx => ctx.db.get(workspaceId)))?.meetingsFolder).toBeUndefined();
  expect(await run(false)).toMatchObject({ files: 5, changed: 1, failed: 0 });
  expect(await rowOf(f, "meetings/2026-10/2026-10-03-test-ffmt0td4.md")).toMatchObject({ noteId: NOTE_ID(105) });
  const top = await rowOf(f, "meetings");
  await f.t.run(ctx => ctx.db.patch(top._id, { role: undefined }));
  expect(await run(false)).toMatchObject({ changed: 1, files: 0 });
  expect((await f.t.run(ctx => ctx.db.get(top._id)))?.role).toBe("meetings");
  expect(await run(false)).toMatchObject({ changed: 0, review: 0, failed: 0 });
});

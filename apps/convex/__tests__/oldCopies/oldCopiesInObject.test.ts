/**
 * Download as folders asks the workspace's own object for the hidden old copies (`functions/oldCopies.ts`), through the
 * real store door. Here the object holds `1-projects/plan.md` among them and Convex's stopped rows do not.
 *
 * Sabotage, confirmed: drop the `catch` in `listForExport` and the last case fails.
 */

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import { OLD_COPIES_ROOT } from "../../functions/lib/fileOps/store";
import { asUser } from "../fixtures.helpers";
import { objectHomeWorkspace } from "../objectHomeWorkspace.helpers";

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout"] }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const NAME = "1-projects/plan.md";

async function hiddenInObject() {
  const w = await objectHomeWorkspace();
  w.stores.get(`workspace:${w.workspaceId}`)!.sql.exec("UPDATE ws_rows SET path = ? WHERE path = ?", `${OLD_COPIES_ROOT}/${NAME}`, NAME);
  return { ...w, owner: asUser(w.t, w.owner) };
}

test("the object's hidden notes are listed and read", async () => {
  const { owner, workspaceId } = await hiddenInObject();
  expect(await owner.action(api.functions.oldCopies.listForExport, { workspaceId })).toEqual([NAME]);
  const { results } = await owner.action(api.functions.oldCopies.readForExport, { workspaceId, paths: [NAME, "1-projects/other.md"] });
  expect(results).toMatchObject([
    { path: NAME, outcome: "read", note: { text: "# Plan\n" } },
    { path: "1-projects/other.md", outcome: "error" },
  ]);
});

test("a name ending in .MD is a note too: listed, and then readable", async () => {
  const { owner, workspaceId, stores } = await hiddenInObject();
  const loud = NAME.replace(/md$/, "MD");
  stores.get(`workspace:${workspaceId}`)!.sql.exec("UPDATE ws_rows SET path = ? WHERE path = ?", `${OLD_COPIES_ROOT}/${loud}`, `${OLD_COPIES_ROOT}/${NAME}`);
  expect(await owner.action(api.functions.oldCopies.listForExport, { workspaceId })).toEqual([loud]);
  const { results } = await owner.action(api.functions.oldCopies.readForExport, { workspaceId, paths: [loud] });
  expect(results).toMatchObject([{ path: loud, outcome: "read" }]);
});

test("an object that does not answer is a list cut short, never an empty one", async () => {
  const { owner, workspaceId, fail } = await hiddenInObject();
  fail(["ws.rows.files"]);
  expect(await owner.action(api.functions.oldCopies.listForExport, { workspaceId })).toBeNull();
});

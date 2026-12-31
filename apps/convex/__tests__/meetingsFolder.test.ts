import { describe, expect, test } from "vitest";

import { api } from "../_generated/api";
import {
  asUser,
  captureError,
  createUser,
  createWorkspace,
  errorCode,
  setupTest,
} from "./fixtures.helpers";

const DEFAULT_FOLDER = "meetings";

async function workspace() {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "atlas");
  return { t, owner, workspaceId };
}

async function folderOf(t: Awaited<ReturnType<typeof workspace>>["t"], slug: string) {
  const rows = await t.run((ctx) =>
    ctx.db
      .query("workspaces")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .collect(),
  );
  return rows[0]?.meetingsFolder;
}

describe("choosing where meetings land", () => {
  test("a context that has never chosen carries nothing, so the default can move", async () => {
    const { t } = await workspace();
    // Absent, not "0-inbox/meetings": a stored spelling of the default would
    // stop following it, pinning somebody who never expressed a preference.
    expect(await folderOf(t, "atlas")).toBeUndefined();
  });

  test("the workspace list overrides a stale preference", async () => {
    const { t, owner, workspaceId } = await workspace();
    await t.run(async (ctx) => ctx.db.patch(workspaceId, { meetingsFolder: "2-areas/meetings" }));
    const [summary] = await asUser(t, owner).query(
      api.functions.workspaces.listMyWorkspaces,
      {},
    );
    expect(summary?.meetingsFolder).toBe(DEFAULT_FOLDER);
  });
});

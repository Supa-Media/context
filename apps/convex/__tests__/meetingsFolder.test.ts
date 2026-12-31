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

  test("an owner can confirm the fixed folder", async () => {
    const { t, owner, workspaceId } = await workspace();
    const result = await asUser(t, owner).mutation(api.functions.workspaces.setMeetingsFolder, {
      workspaceId,
      folder: DEFAULT_FOLDER,
    });
    expect(result).toEqual({ folder: DEFAULT_FOLDER });
    expect(await folderOf(t, "atlas")).toBe(DEFAULT_FOLDER);
  });

  test("clearing the setting restores Meetings", async () => {
    const { t, owner, workspaceId } = await workspace();
    await asUser(t, owner).mutation(api.functions.workspaces.setMeetingsFolder, {
      workspaceId,
      folder: DEFAULT_FOLDER,
    });
    const result = await asUser(t, owner).mutation(api.functions.workspaces.setMeetingsFolder, {
      workspaceId,
      folder: null,
    });
    expect(result).toEqual({ folder: DEFAULT_FOLDER });
    expect(await folderOf(t, "atlas")).toBe(DEFAULT_FOLDER);
  });

  test("the folder the gateway would refuse is refused here", async () => {
    const { t, owner, workspaceId } = await workspace();
    const refuse = async (folder: string) =>
      errorCode(
        await captureError(() =>
          asUser(t, owner).mutation(api.functions.workspaces.setMeetingsFolder, {
            workspaceId,
            folder,
          }),
        ),
      );

    /*
      Every one of these is a folder `normalizeMeetingFolder` answers `null`
      for, which means the meeting write would reject it. A setting that saves
      a folder the gateway will not honour is a control that appears to work
      and files somewhere else — the exact defect that module exists to close.
    */
    expect(await refuse("")).toBe("MEETINGS_FOLDER_INVALID");
    expect(await refuse("/")).toBe("MEETINGS_FOLDER_INVALID");
    expect(await refuse("2-areas/meetings")).toBe("MEETINGS_FOLDER_INVALID");
    expect(await refuse(".plumbing/meetings")).toBe("MEETINGS_FOLDER_INVALID");
    expect(await refuse("2-areas/../../etc")).toBe("MEETINGS_FOLDER_INVALID");
    expect(await refuse("2-areas/a..b")).toBe("MEETINGS_FOLDER_INVALID");
    expect(await refuse("1-projects/board.md")).toBe("MEETINGS_FOLDER_INVALID");

    // And none of it was written.
    expect(await folderOf(t, "atlas")).toBeUndefined();
  });

  test("a shared workspace has no such setting, because nothing would read it", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "atlas-team", { kind: "shared" });
    // Meetings are offered your own workspace first; a shared one is the *second*
    // offer and takes its folder from the page you are standing on.
    const error = await captureError(() =>
      asUser(t, owner).mutation(api.functions.workspaces.setMeetingsFolder, {
        workspaceId,
        folder: "2-areas/meetings",
      }),
    );
    expect(errorCode(error)).toBe("MEETINGS_FOLDER_NOT_PERSONAL");
  });

  test("a member cannot choose where an owner's meetings land", async () => {
    const { t, owner, workspaceId } = await workspace();
    const stranger = await createUser(t, "stranger@example.invalid");
    const error = await captureError(() =>
      asUser(t, stranger).mutation(api.functions.workspaces.setMeetingsFolder, {
        workspaceId,
        folder: "2-areas/meetings",
      }),
    );
    expect(errorCode(error)).toBeDefined();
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

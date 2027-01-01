/**
 * Which workspaces the share dialog offers "All Context users" in (`docs/decisions/privacy-and-sharing/all-context-users.md`).
 *
 * Sabotage: mark only the pin's row `offersAllContextUsers` in `lib/workspaces/list.ts`, not a real member's:
 * "everybody's row offers All Context users" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { api } from "../../_generated/api";
import { asUser, createUser, createWorkspace, setupTest } from "../fixtures.helpers";

describe("the console says where All Context users is offered", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("everybody's row offers All Context users, the real members' rows included", async () => {
    const t = setupTest();
    // The pinned workspace as it really is: shared, created by an address the deployment trusts.
    vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid");
    const staff = await createUser(t, "staff@example.invalid");
    await createWorkspace(t, staff, "staff-personal");
    const pinnedId = await createWorkspace(t, staff, PINNED_CONTEXT_SLUG, { kind: "shared", displayName: "Context" });
    const tess = await createUser(t, "tess@example.invalid");
    await createWorkspace(t, tess, "tess");
    const pinRow = (await asUser(t, tess).query(api.functions.workspaces.listMyWorkspaces, {})).find(
      (w) => w.workspaceId === pinnedId,
    );
    const staffRows = await asUser(t, staff).query(api.functions.workspaces.listMyWorkspaces, {});
    // The share dialog is the owner's, and the owner is a real member: the flag cannot be the pin's alone.
    expect(pinRow?.offersAllContextUsers).toBe(true);
    expect(staffRows.find((w) => w.workspaceId === pinnedId)).toMatchObject({ role: "owner", offersAllContextUsers: true });
    expect(staffRows.find((w) => w.workspaceId === pinnedId)?.pinned).toBeUndefined();
    expect(staffRows.find((w) => w.slug === "staff-personal")?.offersAllContextUsers).toBeUndefined();
  });
});

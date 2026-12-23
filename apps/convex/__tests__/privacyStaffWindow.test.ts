/**
 * `privacyStaffWindow.judged`: for each workspace, whether `files.privacy-from-object` was on for it while it was
 * `staff: true` in code (SUPA-93 step 1): on its object, and every member staff.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted:
 *  - without the `objectHomeNow` check: "a staff workspace not on its object" fails.
 *  - `staff` left true after a non-staff member: "one member who is not staff" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { createUser, createWorkspace, setupTest } from "./fixtures.helpers";
import { putOnObject } from "./treeCopyStop.helpers";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";

const STAFF = "staff-window@example.invalid";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("which workspaces the staff flag judged by the object's rules", () => {
  test("a staff workspace on its object is staff_judged; the others say why not", async () => {
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, STAFF);
    const t = setupTest();
    const staff = await createUser(t, STAFF);
    const person = await createUser(t, "person-window@example.invalid");
    const staffObject = (await createWorkspace(t, staff, "staffobject")) as Id<"workspaces">;
    const staffBucket = (await createWorkspace(t, staff, "staffbucket")) as Id<"workspaces">;
    const personObject = (await createWorkspace(t, person, "personobject")) as Id<"workspaces">;
    const mixed = (await createWorkspace(t, staff, "mixedobject")) as Id<"workspaces">;
    await t.run(async (ctx) => {
      await ctx.db.insert("workspaceMembers", { workspaceId: mixed, userId: person, role: "member", joinedAt: 1 });
    });
    for (const id of [staffObject, personObject, mixed]) await putOnObject(t, id);

    const answer = await t.query(internal.functions.privacyStaffWindow.judged, {
      workspaceIds: [staffObject, staffBucket, personObject, mixed, "not-an-id"],
    });
    expect(answer.flagRow).toBeNull();
    expect(answer.words).toEqual(["staff_judged", "not_object", "not_all_staff", "not_all_staff", "unknown"]);
  });
});

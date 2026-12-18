/**
 * CLEAN URLS' RESERVED NAMES STOP NEW CLAIMS, NEVER TAKE A WORKSPACE AWAY (SUPA-233).
 *
 * `CLEAN_URL_RESERVED_NAMES` (`/sign-in`, `/agents`, `/claude`, ...) are refused as new handles and slugs, stay free as
 * group labels, and a claim made before the reservation still resolves for its members. Every value here is fake.
 *
 * Sabotage record: dropping the reserved-reason exception in `resolveMyName` → "an existing holder still resolves"
 * fails; reserving the names as group labels too → "group labels" fails.
 */

import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import { CLEAN_URL_RESERVED_NAMES } from "../functions/lib/cleanUrlReservedNames";
import { RESERVED_GROUP_LABELS, RESERVED_NAMES, validateName } from "../functions/lib/names";
import { asUser, createUser, createWorkspace, setupTest } from "./fixtures.helpers";

describe("Clean URLs' reserved names", () => {
  test("are refused as new handles and slugs", () => {
    for (const name of CLEAN_URL_RESERVED_NAMES) {
      expect(RESERVED_NAMES.has(name)).toBe(true);
      expect(validateName(name)).toMatchObject({ ok: false, reason: "reserved" });
    }
  });

  test("stay free as group labels", () => {
    for (const name of CLEAN_URL_RESERVED_NAMES) {
      expect(RESERVED_GROUP_LABELS.has(name)).toBe(false);
    }
  });

  test("an existing holder still resolves, a stranger still gets null", async () => {
    const t = setupTest();
    const alice = await createUser(t, "alice@example.invalid");
    const stranger = await createUser(t, "stranger@example.invalid");
    const workspaceId = await createWorkspace(t, alice, "atlas");
    // A claim made before the name was reserved.
    await t.run(async (ctx) => {
      const claim = await ctx.db
        .query("names")
        .withIndex("by_name", (q) => q.eq("name", "atlas"))
        .unique();
      await ctx.db.patch(claim!._id, { name: "claude" });
    });

    expect(
      await asUser(t, alice).query(api.functions.names.resolveMyName, { name: "claude" }),
    ).toMatchObject({ workspaceId, role: "owner" });
    expect(
      await asUser(t, stranger).query(api.functions.names.resolveMyName, { name: "claude" }),
    ).toBeNull();
    // Reserved and never claimed: no row, so null like any unclaimed name.
    expect(
      await asUser(t, alice).query(api.functions.names.resolveMyName, { name: "grokbot" }),
    ).toBeNull();
  });
});

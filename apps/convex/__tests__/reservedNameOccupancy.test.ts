/**
 * CLEAN URLS' RESERVED NAMES STOP NEW CLAIMS, NEVER TAKE A WORKSPACE AWAY (SUPA-233).
 *
 * `CLEAN_URL_RESERVED_NAMES` (`/sign-in`, `/agents`, `/claude`, ...) are refused as new handles and slugs, stay free as
 * group labels, and a claim made before the reservation still resolves for its members. The occupancy query says,
 * per reserved name, only whether it is held and by which kind of claim. Every value here is fake.
 *
 * Sabotage record: dropping the reserved-reason exception in `resolveMyName` → "an existing holder still resolves"
 * fails; reserving the names as group labels too → "group labels" fails.
 */

import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import {
  CLEAN_URL_RESERVED_NAMES,
  RESERVED_GROUP_LABELS,
  RESERVED_NAMES,
  validateName,
} from "../functions/lib/names";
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

  test("the occupancy query names the kind of claim and nothing about who", async () => {
    const t = setupTest();
    const alice = await createUser(t, "alice@example.invalid");
    await createWorkspace(t, alice, "atlas");
    expect(await t.query(internal.functions.reservedNameOccupancy.run, {})).toMatchObject({
      checked: CLEAN_URL_RESERVED_NAMES.length,
      held: 0,
    });

    await t.run(async (ctx) => {
      const claim = await ctx.db
        .query("names")
        .withIndex("by_name", (q) => q.eq("name", "atlas"))
        .unique();
      await ctx.db.patch(claim!._id, { name: "agents" });
    });
    const answer = await t.query(internal.functions.reservedNameOccupancy.run, {});
    expect(answer.held).toBe(1);
    expect(answer.names.find((entry) => entry.name === "agents")).toEqual({ name: "agents", kind: "workspace" });
    expect(answer.names.filter((entry) => entry.kind === null)).toHaveLength(CLEAN_URL_RESERVED_NAMES.length - 1);
    for (const entry of answer.names) expect(Object.keys(entry).sort()).toEqual(["kind", "name"]);
  });
});

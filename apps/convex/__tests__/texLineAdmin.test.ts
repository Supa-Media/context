/**
 * STAFF SWITCHING A TEX CHAT BETWEEN PRODUCTION AND STAGING — `functions/texLineAdmin.ts`.
 *
 * What matters: `myStaffHandle` names only its own caller, and only when they are staff (anyone else gets null, never
 * why); `personTexGroups` is staff only and lists the chats a person was last worked out to be in, by key and name.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted, 2026-12-01:
 *
 *   `myStaffHandle` without `requireAdmin`                       "names its staff caller ..." fails
 *   `personTexGroups` without `requireAdmin`                     "is staff only ..." fails
 */

import { afterEach, beforeEach, expect, test } from "vitest";
import { api } from "../_generated/api";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { asUser, captureError, createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";

const STAFF = "staff@context.invalid";
let previous: string | undefined;

beforeEach(() => {
  previous = process.env[ADMIN_EMAILS_ENV_VAR];
  process.env[ADMIN_EMAILS_ENV_VAR] = STAFF;
});
afterEach(() => {
  if (previous === undefined) delete process.env[ADMIN_EMAILS_ENV_VAR];
  else process.env[ADMIN_EMAILS_ENV_VAR] = previous;
});

async function staffId(t: TestConvex) {
  return await t.run(async (ctx) => ctx.db.insert("users", { email: STAFF, emailVerificationTime: Date.now() } as never));
}

const key = (n: number) => n.toString(16).padStart(64, "0");

test("names its staff caller, with their handle, and nobody else", async () => {
  const t = setupTest();
  const me = await staffId(t);
  await createWorkspace(t, me, "staffer", { kind: "personal" });
  expect(await asUser(t, me).query(api.functions.texLineAdmin.myStaffHandle, {})).toEqual({ userId: me, handle: "staffer" });
  const ana = await createUser(t, "ana@example.invalid");
  expect(await asUser(t, ana).query(api.functions.texLineAdmin.myStaffHandle, {})).toBeNull();
  expect(await t.query(api.functions.texLineAdmin.myStaffHandle, {})).toBeNull();
});

test("is staff only, and lists the chats a person was last worked out to be in", async () => {
  const t = setupTest();
  const me = await staffId(t);
  const ana = await createUser(t, "ana@example.invalid");
  const bo = await createUser(t, "bo@example.invalid");
  await t.run(async (ctx) => {
    await ctx.db.insert("textGroups", { groupKey: key(1), reachPeople: [ana, bo], chatName: "Battle of the Bots", lastSeenAt: 1 } as never);
    await ctx.db.insert("textGroups", { groupKey: key(2), sponsorId: ana, lastSeenAt: 1 } as never);
    await ctx.db.insert("textGroups", { groupKey: key(3), reachPeople: [bo], chatName: "Not hers", lastSeenAt: 1 } as never);
  });
  const answer = await asUser(t, me).query(api.functions.texLineAdmin.personTexGroups, { userId: ana });
  expect(answer.truncated).toBe(false);
  expect(answer.groups.map((g) => [g.groupKey, g.name]).sort()).toEqual([[key(1), "Battle of the Bots"], [key(2), null]]);
  expect(await captureError(() => asUser(t, ana).query(api.functions.texLineAdmin.personTexGroups, { userId: ana }))).toBeTruthy();
});

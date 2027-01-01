/**
 * The addresses an account holds, for whatever is shared with an address (`ownedConfirmedEmailsOf`): the main one once
 * verified and each added sign-in email, and never one that two accounts hold.
 *
 * Sabotage (run by hand, each must fail a test here):
 *  - drop the `accountForEmail === userId` check: "an address two accounts hold is neither's" fails;
 *  - cap the list at ten addresses, so the eleventh (a main plus ten added) is dropped: "a full account" fails;
 *  - count `users.email` without `emailVerificationTime`, in `confirmedEmailsOf` AND in `accountsForEmail`: "an
 *    unverified main address is not held" fails. One layer alone is not enough: the ownership lookup refuses it too.
 */

import { expect, test } from "vitest";
import type { Id } from "../_generated/dataModel";
import { ownedConfirmedEmailsOf } from "../functions/lib/signInEmails";
import { createUser, setupTest } from "./fixtures.helpers";

async function world() {
  const t = setupTest();
  const kola = await createUser(t, "kola@example.test");
  const bob = await createUser(t, "bob@example.test");
  const add = (userId: Id<"users">, email: string, addedAt = 1) => t.run((ctx) => ctx.db.insert("signInEmails", { userId, email, addedAt }));
  const held = (userId: Id<"users">) => t.run((ctx) => ownedConfirmedEmailsOf(ctx, userId));
  return { t, kola, bob, add, held };
}

test("a full account holds its verified main address and all ten added ones, until one is taken off", async () => {
  const w = await world();
  const added = Array.from({ length: 10 }, (_, i) => `kola.${i}@example.test`);
  for (const [i, email] of added.entries()) await w.add(w.kola, email, 1000 + i);
  expect((await w.held(w.kola)).sort()).toEqual([...added, "kola@example.test"].sort());
  await w.t.run(async (ctx) => {
    const row = await ctx.db.query("signInEmails").withIndex("by_user", (q) => q.eq("userId", w.kola)).first();
    await ctx.db.delete(row!._id);
  });
  expect(await w.held(w.kola)).toHaveLength(10);
  expect(await w.held(w.bob)).toEqual(["bob@example.test"]);
});

test("an unverified main address is not held", async () => {
  const w = await world();
  await w.t.run((ctx) => ctx.db.patch(w.bob, { emailVerificationTime: undefined }));
  expect(await w.held(w.bob)).toEqual([]);
});

test("an address two accounts hold is neither's", async () => {
  const w = await world();
  await w.add(w.kola, "shared.inbox@example.test");
  await w.add(w.bob, "shared.inbox@example.test");
  expect(await w.held(w.kola)).toEqual(["kola@example.test"]);
  expect(await w.held(w.bob)).toEqual(["bob@example.test"]);
});

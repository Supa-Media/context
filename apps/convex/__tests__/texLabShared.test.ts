/**
 * THE LAB'S "SHARED WITH DEVELOPERS" CHATS (`functions/lib/texLabShared.ts`, Dev2, 2026-11-16).
 *
 *  1. A person's 1:1 is listed only while they say yes (Settings → Feedback or by text), and leaves the moment they
 *     say no; the caller's own chats are never here.
 *  2. A group chat is listed only when everybody in it said yes or is on the team, and at least one said yes: one
 *     person who has not keeps the whole chat out.
 *  3. Each listed chat names where its history file lives: the person's own workspace, or the group's chat object.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record (temporary local edits, reverted, 2026-11-16)
 *
 *   `sharedChats` skipping the everyone check                    1 failed ("a group counts only when everybody ...")
 *   (2026-11-30) `devShareOf` skipping the team check              1 failed ("Tex's Worker is told each person ...")
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import type { Id } from "../_generated/dataModel";
import { addMember, createUser, createWorkspace, setupTest } from "./fixtures.helpers";
import { devShareOf, sharedChats } from "../functions/lib/texLabShared";

const GROUP_A = "a".repeat(64);
const GROUP_B = "b".repeat(64);

afterEach(() => vi.unstubAllEnvs());

describe("chats shared with the developers", () => {
  test("a yes lists the 1:1, a no takes it away, and never the caller's own", async () => {
    const t = setupTest();
    const dev = await createUser(t, "dev@example.invalid");
    await createWorkspace(t, dev, "devperson", { kind: "personal" });
    const sam = await createUser(t, "sam@example.invalid");
    const samWs = await createWorkspace(t, sam, "samperson", { kind: "personal" });
    const lee = await createUser(t, "lee@example.invalid");
    await createWorkspace(t, lee, "leeperson", { kind: "personal" });
    const listed = await t.run((ctx) => sharedChats(ctx, dev, [{ userId: sam, sharedAt: 5 }, { userId: dev, sharedAt: 6 }]));
    expect(listed.map((c) => [c.key, c.kind, c.name, c.owner])).toEqual([[`u:${sam}`, "1:1", "@samperson", { person: samWs }]]);
    expect(await t.run((ctx) => sharedChats(ctx, dev, [{ userId: dev, sharedAt: 6 }]))).toEqual([]);
  });

  test("a group counts only when everybody said yes or is on the team; one person who has not keeps it out", async () => {
    vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid");
    const t = setupTest();
    const staff = await createUser(t, "staff@example.invalid");
    const pinned = await createWorkspace(t, staff, PINNED_CONTEXT_SLUG, { kind: "shared", displayName: "Context" });
    const dev = await createUser(t, "dev@example.invalid");
    await createWorkspace(t, dev, "devperson", { kind: "personal" });
    const people: Record<string, Id<"users">> = {};
    for (const name of ["sam", "lee", "kai", "teammate"]) {
      people[name] = await createUser(t, `${name}@example.invalid`);
      await createWorkspace(t, people[name], name + "person", { kind: "personal" });
    }
    await addMember(t, pinned, people.teammate, "member");
    const said = [
      { userId: people.sam, sharedAt: 5 },
      { userId: people.lee, sharedAt: 6 },
    ];
    await t.run(async (ctx) => {
      // Everybody said yes or is on the team.
      await ctx.db.insert("textGroups", { groupKey: GROUP_A, lastSeenAt: 10, homeUsers: [people.sam, people.lee, people.teammate], chatName: "Trip" });
      // Kai never said yes.
      await ctx.db.insert("textGroups", { groupKey: GROUP_B, lastSeenAt: 11, homeUsers: [people.sam, people.kai] });
    });
    const groups = (await t.run((ctx) => sharedChats(ctx, dev, said))).filter((c) => c.kind === "group");
    expect(groups.map((c) => [c.key, c.name, c.people, c.owner, [...c.sharedBy].sort()])).toEqual([[GROUP_A, "Trip", 3, { chat: GROUP_A }, ["leeperson", "samperson"]]]);
    // A group the caller is in is under "Your account", not here.
    await t.run(async (ctx) => {
      const row = await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", GROUP_A)).unique();
      await ctx.db.patch(row!._id, { homeUsers: [people.sam, dev] });
    });
    expect((await t.run((ctx) => sharedChats(ctx, dev, [...said, { userId: dev, sharedAt: 7 }]))).some((c) => c.key === GROUP_A)).toBe(false);
  });

  
  });

describe("a group turn's people, for Tex's Worker to tell it its own sharing (Dev2, 2026-11-17)", () => {
  test("Tex's Worker is told each person by id, handle and team, to count its own yeses against", async () => {
    vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid");
    const t = setupTest();
    const staff = await createUser(t, "staff@example.invalid");
    const pinned = await createWorkspace(t, staff, PINNED_CONTEXT_SLUG, { kind: "shared", displayName: "Context" });
    const sam = await createUser(t, "sam@example.invalid");
    await createWorkspace(t, sam, "samperson", { kind: "personal" });
    const teammate = await createUser(t, "teammate@example.invalid");
    await createWorkspace(t, teammate, "teammateperson", { kind: "personal" });
    await addMember(t, pinned, teammate, "member");
    const { devPeople } = await t.run((ctx) => devShareOf(ctx, { homeUsers: [sam, teammate, sam] }));
    expect(devPeople).toEqual([
      { userId: sam, name: "samperson", team: false },
      { userId: teammate, name: "teammateperson", team: true },
    ]);
  });
});

describe("the Lab's list from Tex's own yeses (the Tex/Context split, 2026-11-30)", () => {
  test("the yeses Tex's Worker sends are counted, and an id that is not an account is dropped", async () => {
    const t = setupTest();
    const dev = await createUser(t, "dev@example.invalid");
    await createWorkspace(t, dev, "devperson", { kind: "personal" });
    const sam = await createUser(t, "sam@example.invalid");
    const samWs = await createWorkspace(t, sam, "samperson", { kind: "personal" });
    const lee = await createUser(t, "lee@example.invalid");
    await createWorkspace(t, lee, "leeperson", { kind: "personal" });
    const listed = await t.run((ctx) => sharedChats(ctx, dev, [{ userId: sam, sharedAt: 5 }, { userId: "notanaccount", sharedAt: 6 }]));
    expect(listed.map((c) => [c.key, c.sharedAt, c.owner])).toEqual([[`u:${sam}`, 5, { person: samWs }]]);
    expect(await t.run((ctx) => sharedChats(ctx, dev, []))).toEqual([]);
  });
});

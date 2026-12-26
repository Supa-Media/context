import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { asUser, createUser, createWorkspace } from "./fixtures.helpers";
import { migrate, pinnedWorld } from "./pinnedReaders.helpers";

/**
 * THE CHAT HOMES CENSUS ANSWERS COUNTS AND CODES, NEVER A NAME (2026-11-01; `functions/texChatHomeCensus.ts`).
 *
 * A chat whose home was never made keeps its memory in its bound workspace with nothing logged. The census says how
 * many chats have a home and, for one chat picked by the hash its memory note is named by, which code it is.
 *
 * Sabotage record: `homeCode` answering "ok" whatever the row → "a chat with no home is counted as one" fails.
 * `recent` (2026-12-02, staging's group with no shared workspace): `payer` answering payerPaused false whatever the
 * pause row → "the newest chats say whether their payer can pay" fails.
 */

vi.setConfig({ testTimeout: 60_000 });

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const ADA = "+15555550100";
const BO = "+15555550111";

async function hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("the chat homes census", () => {
  test("a chat with a home is counted as one, a chat with no home is counted as none, and only codes leave", async () => {
    const w = await pinnedWorld();
    await migrate(w);
    const post = async (path: string, body: unknown) =>
      JSON.parse(await (await w.t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` }, body: JSON.stringify(body) })).text()) as Record<string, unknown>;
    for (const [name, phone] of [["ada", ADA], ["bo", BO]] as const) {
      const userId = await createUser(w.t, `${name}@example.invalid`);
      await createWorkspace(w.t, userId, name, { kind: "personal" });
      const { code } = await asUser(w.t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
      await post("/agent-texts/link", { phone, code });
    }
    expect((await post("/agent-texts/group", { line: LINE, groupId: GROUP, sender: ADA, participants: [ADA, BO, LINE], mint: true })).status).toBe("ready");
    const homeless = "e".repeat(64);
    await w.t.run(async (ctx) => {
      await ctx.db.insert("textGroups", { groupKey: homeless, lastSeenAt: Date.now() });
    });
    const answer = await w.t.query(internal.functions.texChatHomeCensus.census, { match: (await hex(homeless)).slice(0, 12) });
    expect(answer).toMatchObject({ pin: "ok", chats: 2, homes: { ok: 1, no_words: 1 } });
    expect(answer.matched).toEqual([expect.objectContaining({ home: "no_words", homeUsers: 0 })]);
    expect(JSON.stringify(answer)).not.toMatch(/eeee|tex\/groups|@/);
  });

  test("counts the chats that borrow a computer, and those where lending still works for somebody", async () => {
    const w = await pinnedWorld();
    const people = await Promise.all(["ada", "bo", "gone"].map((name) => createUser(w.t, `${name}@example.invalid`)));
    const [ada, bo, gone] = people as [(typeof people)[number], (typeof people)[number], (typeof people)[number]];
    const home = await createWorkspace(w.t, ada, "ada", { kind: "personal" });
    const lend = async (letter: string, homeUsers: typeof people, ownerId: typeof ada, status: "active" | "revoked" = "active") =>
      await w.t.run(async (ctx) => {
        const groupKey = letter.repeat(64);
        await ctx.db.insert("textGroups", { groupKey, homeUsers, lastSeenAt: 1 });
        const machineId = await ctx.db.insert("texMachines", { workspaceId: home, ownerId, name: "a-laptop", os: "macos", publicKey: "A".repeat(43), hashedGrant: letter.repeat(64), status, createdAt: 1 });
        await ctx.db.insert("texMachineChats", { groupKey, machineId, workspaceId: home, ownerId, createdAt: 1 });
      });
    await lend("a", [ada, bo], ada);
    await lend("b", [ada, bo], bo);
    // Lent by somebody who left the chat, and one that was disconnected: neither is borrowed.
    await lend("c", [ada, bo], gone);
    await lend("d", [ada, bo], ada, "revoked");
    const said = async () => (await w.t.query(internal.functions.texChatHomeCensus.census, {})).lending;
    expect(await said()).toEqual({ lent: 2, works: 2 });
    // Ended for Bo alone: Ada can still use her own in the first chat, and nobody can use Bo's in the second.
    await w.t.run(async (ctx) => {
      await ctx.db.insert("featureFlags", { flagId: "tex.no-group-lending", mode: "people", updatedAt: 1, updatedBy: ada });
      await ctx.db.insert("featureFlagPeople", { flagId: "tex.no-group-lending", userId: bo, addedAt: 1, addedBy: ada });
    });
    expect(await said()).toEqual({ lent: 2, works: 1 });
  });

  test("the newest chats say whether their payer can pay, and why the pin resolves, by codes only", async () => {
    const w = await pinnedWorld();
    await migrate(w);
    const paused = await createUser(w.t, "paused@example.invalid");
    await createWorkspace(w.t, paused, "paused", { kind: "personal" });
    const noHome = await createUser(w.t, "nohome@example.invalid");
    const now = Date.now();
    await w.t.run(async (ctx) => {
      await ctx.db.insert("phoneSignInPauses", { userId: paused, pausedAt: now });
      await ctx.db.insert("textGroups", { groupKey: "a".repeat(64), lastSeenAt: now - 60_000, sponsorId: paused });
      await ctx.db.insert("textGroups", { groupKey: "b".repeat(64), lastSeenAt: now - 120_000, boundBy: noHome });
      await ctx.db.insert("textGroups", { groupKey: "c".repeat(64), lastSeenAt: now - 600_000 });
    });
    const answer = await w.t.query(internal.functions.texChatHomeCensus.census, { recent: 3 });
    expect(answer.pinWhy).toBe("ok");
    expect(answer.recent).toEqual([
      expect.objectContaining({ home: "no_words", seen: "under_1h", payer: "sponsor", payerPaused: true, payerPersonal: true }),
      expect.objectContaining({ home: "no_words", seen: "under_1h", payer: "bound_by", payerPaused: false, payerPersonal: false }),
      expect.objectContaining({ home: "no_words", seen: "under_1h", payer: "none" }),
    ]);
    expect(JSON.stringify(answer)).not.toMatch(/aaaa|bbbb|example|@/);
    expect(JSON.stringify(answer)).not.toMatch(/minutesSinceSeen/);
  });
});

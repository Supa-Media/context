/**
 * THE CHAT NOTES CENSUS ANSWERS COUNTS, NEVER A NAME (2026-11-30; `functions/chatNotesCensus.ts`).
 *
 * One shared workspace keeps a CEO chat's old memory and voice, a staff chat's memory, a note named by nobody's key
 * and the workspace's playbook under `tex/groups/`. The census counts them by kind, says which a chat owns and has a
 * home for, and how many readers the seal took each from. Every value here is fake.
 *
 * Sabotage record: counting every member as a lost reader (ignoring `homeUsers`) → "lost readers" fails.
 */

import { describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import { memoryS3 } from "./storeStub.helpers";
import { addMember, copyTree, createUser, createWorkspace, seedStorageBinding, setupTest } from "./fixtures.helpers";
import { kindOf } from "../functions/chatNotesCensus";

vi.setConfig({ testTimeout: 60_000 });

async function hash12(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 12);
}

describe("the chat notes census", () => {
  test("counts notes by kind, owners and lost readers, and nothing that names anyone leaves", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.invalid");
    const ws = await createWorkspace(t, owner, "kiln-co", { kind: "shared", displayName: "Kiln Co" });
    const ceo = await createUser(t, "ceo@example.invalid");
    const staffer = await createUser(t, "staffer@example.invalid");
    for (const user of [ceo, staffer]) await addMember(t, ws, user, "member", owner);
    const ceoKey = "a".repeat(64);
    const staffKey = "b".repeat(64);
    await t.run(async (ctx) => {
      await ctx.db.insert("textGroups", { groupKey: ceoKey, lastSeenAt: 1, homeWords: "orbit-lamp-moss", homeUsers: [ceo] });
      await ctx.db.insert("textGroups", { groupKey: staffKey, lastSeenAt: 1, homeUsers: [staffer] });
    });
    const backend = memoryS3("kiln-co-notes");
    backend.seed("index.md", "# Kiln Co\n");
    backend.seed(`tex/groups/chat-${await hash12(ceoKey)}.md`, "# memory\n");
    backend.seed(`tex/groups/voice-${await hash12(ceoKey)}.md`, "- short\n");
    backend.seed(`tex/groups/chat-${await hash12(staffKey)}.md`, "# memory\n");
    backend.seed("tex/groups/chat-0123456789ab.md", "# memory\n");
    backend.seed("tex/groups/playbook.md", "# Playbook\n");
    backend.seed("guides/start.md", "# Start\n");
    vi.stubGlobal("fetch", backend.fetchImpl);
    await seedStorageBinding(t, { workspaceId: ws, boundBy: owner, bucket: "kiln-co-notes" });
    await copyTree(t, ws);

    const answer = await t.query(internal.functions.chatNotesCensus.run, {});
    expect(answer).toMatchObject({
      workspacesWithNotes: 1,
      shared: 1,
      notes: { memory: 3, voice: 1, playbook: 1, other: 0 },
      owned: 3,
      ownedWithHome: 2,
      unowned: 1,
    });
    // Three members each lose 5 notes, less the CEO's own two and the staffer's own one.
    expect(answer.lostReaders).toBe(3 * 5 - 3);
    expect(answer.chatMembersLost).toBe(3);
    expect(answer.lostAccounts).toBe(3);
    expect(JSON.stringify(answer)).not.toMatch(/tex\/groups|kiln|aaaa|bbbb|@|orbit/);
  });

  test("names each kind by its path alone", () => {
    expect(kindOf("tex/groups/chat-0123456789ab.md")).toEqual({ kind: "memory", hash: "0123456789ab" });
    expect(kindOf("tex/groups/voice-0123456789ab.md")).toEqual({ kind: "voice", hash: "0123456789ab" });
    expect(kindOf("tex/groups/playbook.md").kind).toBe("playbook");
    expect(kindOf("tex/groups/orbit-lamp-moss/history.md").kind).toBe("other");
  });
});

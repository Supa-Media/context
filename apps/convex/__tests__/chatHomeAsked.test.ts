/**
 * A group chat's home asked of the real workspace object (`apps/mcp/src/workspaceStore/chatHomeWrite.js`) by the chat's
 * own turns (`functions/lib/chatHomes/`).
 *
 * Covers: the first turn makes the home there and keeps its token, with no folder and no grant in Convex; somebody who
 * leaves comes off it, also when the object fails first; a turn the object doesn't answer keeps nothing and answers
 * 503, and the next one makes the same home; a turn overtaken by another of its chat while the object is asked leaves
 * the newer one's people on the home; words another chat has are passed over; a home another chat holds under this
 * chat's own recorded words is refused, never taken; and after a deploy a home from before keeps the token it had, gets
 * its people told, and a telling that ran out of tries starts again.
 *
 * Sabotage, each confirmed to fail a case here: answer "failed" as done in `tellHomeObject`; carry on with no home when
 * the object is silent (`withHome.ts`); stop at the first `TAKEN`; ask for a new home with this turn's people and time
 * (the overtaken turn); leave the spent job as it is in `chatHomesPush.ts`.
 *
 * Every value is fake.
 */

import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { workspaceAccess } from "../../mcp/src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../../mcp/src/workspaceStore/mirrorOutbox.js";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { MAX_ATTEMPTS } from "../functions/lib/accessHandOff/tries";
import { homeWordsOf } from "../functions/lib/chatHomes/words";
import { groupKeyOf } from "../functions/textGroups";
import { addMember, asUser, createUser, createWorkspace } from "./fixtures.helpers";
import { homeTold } from "./homeTold.helpers";
import { moveOnto, world } from "./workspaceObjectWorld.helpers";

vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => vi.stubEnv("ADMIN_EMAILS", "object-push@example.com"));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const ADA = "+15555550100";
const BO = "+15555550111";
const OP = "ws.write.chatHome";

type W = Awaited<ReturnType<typeof world>>;
type Access = ReturnType<typeof workspaceAccess>;

async function post(w: W, path: string, body: unknown) {
  const response = await w.t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` }, body: JSON.stringify(body) });
  return { status: response.status, answer: JSON.parse(await response.text()) as Record<string, unknown> };
}
const turn = (w: W, participants: string[], more: Record<string, unknown> = {}) => post(w, "/agent-texts/group", { line: LINE, groupId: GROUP, sender: ADA, participants: [...participants, LINE], mint: true, ...more });

async function texter(w: W, name: string, phone: string) {
  const userId = await createUser(w.t, `${name}@example.invalid`);
  await createWorkspace(w.t, userId, name, { kind: "personal" });
  const { code } = await asUser(w.t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await post(w, "/agent-texts/link", { phone, code })).answer.status).toBe("linked");
  return userId;
}

/** The pinned workspace on its object, whose access is its own, and a chat of Ada and Bo. */
async function asked(chatHomes: Record<string, string> = {}) {
  const w = await world();
  const ada = await texter(w, "ada", ADA);
  const bo = await texter(w, "bo", BO);
  const studio = await createWorkspace(w.t, bo, "studio", { kind: "shared" });
  await addMember(w.t, studio, ada, "editor");
  await w.t.run(async (ctx) => await ctx.db.patch(w.workspaceId, { slug: PINNED_CONTEXT_SLUG }));
  await moveOnto(w);
  const store = w.stores.get(`workspace:${w.workspaceId}`)! as unknown as { sql: never; transact: <T>(work: () => T) => T; access: Access; mirror: unknown; flushMirror: unknown; mirrorSoon: unknown };
  store.access = workspaceAccess(store.sql);
  store.mirror = mirrorOutbox(store.sql);
  store.flushMirror = async () => ({ done: true });
  store.mirrorSoon = () => {};
  store.transact(() => store.access.put({ version: 5, rows: [], pending: [], accounts: true, sealsChats: true, chatHomes, moving: 0, granters: true, dated: true } as never));
  store.transact(() => store.access.mint(5));
  const named = () => store.access.set()!.rows.map((row: { path: string; base: string; grantees: { id: string; role: string }[] }) => [row.path, row.base, row.grantees.map((grantee) => `${grantee.id}:${grantee.role}`).sort()]);
  return { ...w, ada, bo, named, homes: () => store.access.chatHomes() };
}

const chatOf = (w: W) => w.t.run(async (ctx) => await ctx.db.query("textGroups").first());
const edits = (...people: Id<"users">[]) => people.map((userId) => `${userId}:edit`).sort();

describe("a chat's home, asked of its object", () => {
  test("the first turn makes it there, and Convex keeps its words, its people and its token alone", async () => {
    const w = await asked();
    expect(await turn(w, [ADA, BO])).toMatchObject({ status: 200, answer: { status: "ready", minted: true } });
    const chat = (await chatOf(w))!;
    const home = `tex/groups/${chat.homeWords}`;
    expect(chat.homeWords).toBe(await homeWordsOf(chat.groupKey, 0));
    expect(w.named()).toEqual([[home, "private", edits(w.ada, w.bo)]]);
    expect(w.homes()).toEqual({ [chat.homeWords!]: chat.groupKey });
    expect(chat.homeNote).toMatch(/^[a-z0-9_-]{8,64}$/);
    expect(await w.lookup(`${home}/routines`, "private")).toMatchObject({ found: false });
    expect(await w.t.run(async (ctx) => (await ctx.db.query("nodes").collect()).filter((row) => row.path.startsWith("tex/groups")))).toEqual([]);
    expect(await w.t.run(async (ctx) => await ctx.db.query("nodeAccess").collect())).toEqual([]);
    // Made, told before the turn answers and told by the queue; then nothing for a turn that changes nobody.
    await homeTold(w.t);
    expect(w.ops().filter((op) => op === OP)).toHaveLength(3);
    expect((await turn(w, [ADA, BO])).answer.status).toBe("ready");
    await homeTold(w.t);
    expect(w.ops().filter((op) => op === OP)).toHaveLength(3);
  });

  test("a turn overtaken by a newer list while the object is asked puts nobody back", async () => {
    const w = await asked();
    const at = Date.now() - 60_000;
    let overtaken = false;
    w.onCall(async (op) => {
      if (op !== OP || overtaken) return;
      overtaken = true;
      expect((await turn(w, [ADA], { listed: [ADA, LINE], readAt: at + 1_000 })).answer.status).toBe("ready");
      await homeTold(w.t);
    });
    expect((await turn(w, [ADA, BO], { listed: [ADA, BO, LINE], readAt: at })).answer.status).toBe("ready");
    await homeTold(w.t);
    expect(overtaken).toBe(true);
    const chat = (await chatOf(w))!;
    expect(chat.homeUsers).toEqual([w.ada]);
    expect(w.named()).toEqual([[`tex/groups/${chat.homeWords}`, "private", edits(w.ada)]]);
  });

  test("after a deploy a home from before keeps its token and has its people told, and a spent telling starts again", async () => {
    const w = await asked();
    await turn(w, [ADA, BO]);
    await homeTold(w.t);
    const chat = (await chatOf(w))!;
    const home = `tex/groups/${chat.homeWords}`;
    // As before this was asked of the object: the row Convex kept, and no token on the chat.
    await w.t.run(async (ctx) => {
      await ctx.db.insert("nodes", { workspaceId: w.workspaceId, noteId: "0190aaaabbbbccccdddd", path: home, name: chat.homeWords!, kind: "folder", observedAt: 1 });
      await ctx.db.patch(chat._id, { homeNote: undefined, homeAt: undefined, homeUsers: [w.ada] });
    });
    w.fail([OP]);
    expect(await w.t.mutation(internal.functions.chatHomesPush.push, {})).toEqual({ queued: 1 });
    expect((await chatOf(w))!.homeNote).toBe("0190aaaabbbbccccdddd");
    const job = (await w.t.run(async (ctx) => await ctx.db.query("accessTakeAways").collect())).find((entry) => entry.kind === "home")!;
    await vi.waitFor(async () => expect((await w.t.run(async (ctx) => await ctx.db.get(job._id)))!.attempt).toBe(1));
    await w.t.run(async (ctx) => await ctx.db.patch(job._id, { attempt: MAX_ATTEMPTS }));
    w.fail([]);
    expect(await w.t.mutation(internal.functions.chatHomesPush.push, {})).toEqual({ queued: 1 });
    await homeTold(w.t);
    expect(w.named()).toEqual([[home, "private", edits(w.ada)]]);
    expect((await chatOf(w))!.homeNote).toBe(chat.homeNote);
    expect(await w.t.mutation(internal.functions.chatHomesPush.push, {})).toEqual({ queued: 0 });
  });

  test("somebody who leaves comes off it, and is tried again until the object took it", async () => {
    const w = await asked();
    await turn(w, [ADA, BO]);
    const home = `tex/groups/${(await chatOf(w))!.homeWords}`;
    w.fail([OP]);
    expect((await turn(w, [ADA])).answer.status).toBe("ready");
    expect((await chatOf(w))!.homeUsers).toEqual([w.ada]);
    const job = await vi.waitFor(async () => {
      const held = (await w.t.run(async (ctx) => await ctx.db.query("accessTakeAways").collect())).find((entry) => entry.kind === "home");
      if (held === undefined || held.attempt !== 1) throw new Error("not tried yet");
      return held;
    });
    expect(w.named()).toEqual([[home, "private", edits(w.ada, w.bo)]]);
    w.fail([]);
    await w.t.action(internal.functions.accessTakeAway.run, { id: job._id, attempt: 1 });
    await homeTold(w.t);
    expect(w.named()).toEqual([[home, "private", edits(w.ada)]]);
  });

  test("a turn the object does not answer keeps nothing, and the next one makes the home", async () => {
    const w = await asked();
    w.fail([OP]);
    expect((await turn(w, [ADA, BO])).status).toBe(503);
    expect(await chatOf(w)).toBeNull();
    expect(await w.t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).filter((grant) => grant.texGroup !== undefined))).toEqual([]);
    w.fail([]);
    expect(await turn(w, [ADA, BO])).toMatchObject({ status: 200, answer: { status: "ready", minted: true, intro: true } });
    expect((await chatOf(w))!.homeNote).toBeDefined();
  });

  test("words another chat has are passed over for the next", async () => {
    const key = await groupKeyOf(LINE, GROUP);
    const taken = await homeWordsOf(key, 0);
    const w = await asked({ [taken]: "f".repeat(64) });
    expect((await turn(w, [ADA, BO])).answer.status).toBe("ready");
    expect((await chatOf(w))!.homeWords).toBe(await homeWordsOf(key, 1));
    expect(w.homes()).toMatchObject({ [taken]: "f".repeat(64) });
  });

  test("a chat whose own words are another chat's there gets no home, and takes nobody's", async () => {
    const w = await asked({ "kite-willow-rocket": "f".repeat(64) });
    const groupKey = await groupKeyOf(LINE, GROUP);
    await w.t.run(async (ctx) => await ctx.db.insert("textGroups", { groupKey, lastSeenAt: 1, homeWords: "kite-willow-rocket", homeUsers: [w.ada] }));
    expect(await turn(w, [ADA, BO])).toMatchObject({ status: 200, answer: { status: "no_shared" } });
    expect(w.homes()).toEqual({ "kite-willow-rocket": "f".repeat(64) });
    expect(w.named()).toEqual([]);
  });
});

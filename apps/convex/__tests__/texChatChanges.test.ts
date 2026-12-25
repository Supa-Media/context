/**
 * HOW MUCH THE LISTS ON TEX'S GROUP CHATS CHANGED, AS TOTALS (`functions/texChatChanges.ts`), asked as the texting Worker
 * asks: `POST /agent-texts/group`, `{ roster: { changes: { from, to } } }`. The audit rows are the ones the real access
 * write records. Every name and address is made up.
 *
 * ## Sabotage record
 *
 *   the client check dropped                                  -> "somebody else's change is not counted" fails
 *   `count` calling a new role an addition                    -> "people and roles" fails
 *   `to` not bounding the read                                -> "only the hours asked for" fails
 *   a share by a chat's Tex counted as an older folder        -> "anything else is counted apart" fails
 *   a row that can't be read passed over                      -> "stops at the first row it can't read" fails
 *   `withOlder` not asking what the chat keeps                -> "a chat that still has an older folder" fails
 *   the folder a chat moved on from not known as one          -> one test fails
 *   only the workspaces the chats are in now read             -> "a workspace the chat has left" fails
 *   no cap on the audit rows one piece reads                  -> "past the most rows" fails
 *   a folder changed in two pieces counted twice, or a piece missed -> "a piece at a time" fails
 *   no cap on changes, or on the hours asked for              -> one test fails each
 *   `other` not counted                                       -> one test fails
 */

import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { CHAT_HOMES_CLIENT_ID } from "../functions/lib/nodes/sealedChats";
import { setAccessRow, type GranteeInput } from "../functions/lib/nodes/setAccess";
import { count, heldIn, MAX_CHANGES, MAX_ROWS, MAX_SPAN_MS, PIECE_MS } from "../functions/texChatChanges";
import { groupKeyOf, TEXTS_GROUP_CLIENT_ID } from "../functions/textGroups";
import { asUser, createUser, createWorkspace, seedTreeRows } from "./fixtures.helpers";
import { migrate, pinnedWorld } from "./pinnedReaders.helpers";

vi.setConfig({ testTimeout: 60_000 });

const SECRET = "test-agent-worker-secret-not-a-real-one";
const HOME = "tex/groups/blue-fox-tide";
const OLD = "tex/chats/first-name";

async function world() {
  const w = await pinnedWorld();
  await migrate(w);
  const [ada, bo, cy] = [await createUser(w.t, "ada-c@example.invalid"), await createUser(w.t, "bo-c@example.invalid"), await createUser(w.t, "cy-c@example.invalid")];
  const own = await createWorkspace(w.t, ada, "acme-changes", { kind: "shared" });
  await seedTreeRows(w.t, w.pinned, [`${HOME}/memory.md`]);
  await seedTreeRows(w.t, own, [`${OLD}/plan.md`, "notes/list.md"]);
  const chatId = await w.t.run(async (ctx) => await ctx.db.insert("textGroups", { groupKey: "a".repeat(64), lastSeenAt: 1, homeWords: "blue-fox-tide", workspaceId: own, guestFolder: OLD }));
  return { ...w, ada, bo, cy, own, chatId };
}
type World = Awaited<ReturnType<typeof world>>;

const people = (...held: [Id<"users">, "view" | "edit"][]): GranteeInput[] => held.map(([userId, role]) => ({ kind: "user", userId, role }));
async function set(w: World, workspaceId: Id<"workspaces">, path: string, grantees: GranteeInput[], clientId: string, kind: "folder" | "file" = "folder") {
  expect(await w.t.run(async (ctx) => await setAccessRow(ctx, { workspaceId, path, base: "private", kind, grantees, actor: { userId: w.ada, role: "owner", clientId } }))).toMatchObject({ ok: true });
}
/** Every audit row so far is put before the hours asked for. */
const settle = (w: World) =>
  w.t.run(async (ctx) => {
    for (const row of await ctx.db.query("auditEvents").collect()) await ctx.db.patch(row._id, { at: 1_000 });
  });
async function ask(w: World, changes: unknown = { from: Date.now() - 60_000, to: Date.now() + 60_000 }, secret = SECRET) {
  const response = await w.t.fetch("/agent-texts/group", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify({ roster: { changes } }) });
  return { status: response.status, body: await response.text() };
}
const totals = async (w: World, changes?: unknown) => JSON.parse((await ask(w, changes)).body) as Record<string, unknown>;
const none = { folders: 0, added: 0, removed: 0, raised: 0, lowered: 0 };

describe("how much the chats' lists changed", () => {
  test("people and roles are counted on homes and older folders, and nothing names anybody", async () => {
    const w = await world();
    await set(w, w.own, OLD, people([w.ada, "view"], [w.bo, "edit"]), TEXTS_GROUP_CLIENT_ID);
    await set(w, w.pinned, HOME, people([w.ada, "view"], [w.bo, "view"]), CHAT_HOMES_CLIENT_ID);
    await settle(w);
    expect(await totals(w)).toEqual({ status: "changes", ok: true, chats: 0, withOlder: 0, home: none, older: none, other: 0 });
    // Bo off and Cy on, and Ada raised; then Ada lowered again.
    await set(w, w.own, OLD, people([w.ada, "edit"], [w.cy, "edit"]), TEXTS_GROUP_CLIENT_ID);
    await set(w, w.own, OLD, people([w.ada, "view"], [w.cy, "edit"]), TEXTS_GROUP_CLIENT_ID);
    await set(w, w.pinned, HOME, people([w.ada, "view"]), CHAT_HOMES_CLIENT_ID);
    const { body } = await ask(w);
    expect(JSON.parse(body)).toEqual({
      status: "changes", ok: true, chats: 1, withOlder: 1, other: 0,
      home: { ...none, folders: 1, removed: 1 },
      older: { folders: 1, added: 1, removed: 1, raised: 1, lowered: 1 },
    });
    for (const secret of [w.ada, w.bo, w.cy, w.own, w.pinned, w.chatId, "blue-fox", "tex/", "acme", "@"]) expect(body).not.toContain(secret);
  });

  test("a chat that still has an older folder says so when only its home changed", async () => {
    const w = await world();
    await settle(w);
    await set(w, w.pinned, HOME, people([w.ada, "view"]), CHAT_HOMES_CLIENT_ID);
    expect(await totals(w)).toMatchObject({ chats: 1, withOlder: 1, older: none });
    await w.t.run(async (ctx) => await ctx.db.patch(w.chatId, { guestFolder: undefined }));
    expect(await totals(w)).toMatchObject({ chats: 1, withOlder: 0, older: none });
  });

  test("an older folder no chat keeps any more, or that a chat left people on, is counted", async () => {
    for (const left of [false, true]) {
      const w = await world();
      const guestLeft = left ? { workspaceId: w.own, path: OLD, users: [w.bo] } : undefined;
      await w.t.run(async (ctx) => await ctx.db.patch(w.chatId, { guestFolder: undefined, guestLeft }));
      await settle(w);
      await set(w, w.own, OLD, people([w.bo, "edit"]), TEXTS_GROUP_CLIENT_ID);
      await set(w, w.pinned, HOME, people([w.ada, "view"]), CHAT_HOMES_CLIENT_ID);
      expect(await totals(w)).toMatchObject({ chats: left ? 1 : 2, withOlder: 1, older: { ...none, folders: 1, added: 1 } });
    }
  });

  test("somebody else's change is not counted, and anything else is counted apart", async () => {
    const w = await world();
    await settle(w);
    await set(w, w.own, OLD, people([w.bo, "edit"]), "an_app");
    expect(await totals(w)).toMatchObject({ chats: 0, older: none, other: 0 });
    // A note a chat's Tex was asked to share is no folder of the chat's.
    await set(w, w.own, "notes/list.md", people([w.bo, "view"]), TEXTS_GROUP_CLIENT_ID, "file");
    expect(await totals(w)).toMatchObject({ chats: 0, older: none, other: 1 });
  });

  test("only the hours asked for are read, and at most three of them", async () => {
    const w = await world();
    await settle(w);
    await set(w, w.own, OLD, people([w.bo, "edit"]), TEXTS_GROUP_CLIENT_ID);
    const now = Date.now();
    expect(await totals(w, { from: now - 120_000, to: now - 60_000 })).toMatchObject({ ok: true, chats: 0 });
    expect(await totals(w, { from: now + 60_000, to: now + 120_000 })).toMatchObject({ ok: true, chats: 0 });
    expect(await totals(w, { from: now - MAX_SPAN_MS, to: now + 1 })).toEqual({ status: "changes", ok: false, why: "bad_window" });
    expect(await totals(w, { from: now, to: now - 1 })).toEqual({ status: "changes", ok: false, why: "bad_window" });
    for (const bad of [null, {}, { from: now }, { from: "1", to: now }]) expect((await ask(w, bad)).status).toBe(400);
  });

  test("it stops at the first row it can't read, and past a cap, with a label and no totals", async () => {
    const w = await world();
    await settle(w);
    const row = (details: Record<string, string | number>) =>
      w.t.run(async (ctx) => await ctx.db.insert("auditEvents", { workspaceId: w.own, actorClientId: TEXTS_GROUP_CLIENT_ID, action: "access.list", paths: [], at: Date.now(), details }));
    const odd = await row({ nodeId: "not-a-row", added: "", removed: "" });
    expect(await totals(w)).toEqual({ status: "changes", ok: false, why: "unreadable" });
    const nodeId = await w.t.run(async (ctx) => String((await ctx.db.query("nodes").first())!._id));
    await w.t.run(async (ctx) => await ctx.db.patch(odd, { details: { nodeId, added: "somebody", removed: "" } }));
    await w.t.run(async (ctx) => await ctx.db.patch(ctx.db.normalizeId("nodes", nodeId)!, { kind: "folder" }));
    expect(await totals(w)).toEqual({ status: "changes", ok: false, why: "unreadable" });
    await w.t.run(async (ctx) => await ctx.db.delete(odd));
    for (let i = 0; i <= MAX_CHANGES; i++) await row({ nodeId, added: "", removed: "" });
    expect(await totals(w)).toEqual({ status: "changes", ok: false, why: "too_many_changes" });
  });

  test("a workspace the chat has left is read: the real command that moves a chat takes its people off the old folder", async () => {
    const w = await world();
    const [line, groupId, phone] = ["+15555550001", "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F", "+15555550100"];
    const post = async (path: string, body: unknown) => {
      const response = await w.t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` }, body: JSON.stringify(body) });
      return (await response.json()) as Record<string, unknown>;
    };
    await createWorkspace(w.t, w.ada, "ada-changes", { kind: "personal" });
    const { code } = await asUser(w.t, w.ada).action(api.functions.textLinks.startPhoneLink, { phone });
    expect(await post("/agent-texts/link", { phone, code })).toMatchObject({ status: "linked" });
    await createWorkspace(w.t, w.ada, "acme-next", { kind: "shared" });
    const groupKey = await groupKeyOf(line, groupId);
    // Bo is on the chat's older folder, which is shared with the chat's group.
    const guestGroupId = await w.t.run(async (ctx) => await ctx.db.insert("workspaceGroups", { workspaceId: w.own, name: "blue fox tide", createdBy: w.ada, createdAt: 1 }));
    await set(w, w.own, OLD, [{ kind: "group", groupId: guestGroupId, role: "edit" }, ...people([w.bo, "edit"])], TEXTS_GROUP_CLIENT_ID);
    await w.t.run(async (ctx) => await ctx.db.patch(w.chatId, { groupKey, boundBy: w.ada, guestGroupId, guestFolderGranted: true, guestFolderUsers: [w.bo] }));
    await settle(w);

    const answer = await post("/agent-texts/group", { line, groupId, sender: phone, participants: [phone, "+15555550111", line], mint: true, command: { kind: "invite", slug: "acme-next" } });
    expect(answer).toMatchObject({ status: "invited", slug: "acme-next" });
    const chat = (await w.t.run(async (ctx) => await ctx.db.get(w.chatId)))!;
    expect([chat.workspaceId === w.own, chat.guestFolder, chat.guestLeft]).toEqual([false, undefined, undefined]);
    expect(await totals(w)).toMatchObject({ ok: true, chats: 1, withOlder: 1, older: { ...none, folders: 1, removed: 1 }, other: 0 });
  });

  test("the hours are read a piece at a time, each change once and a folder once however often it changed", async () => {
    const w = await world();
    await settle(w);
    const nodeId = await w.t.run(async (ctx) => String((await ctx.db.query("nodes").collect()).find((row) => row.kind === "folder" && row.workspaceId === w.own)!._id));
    // Still to come, since the test database never dates a row before the last one.
    const from = Date.now() + PIECE_MS;
    const to = from + 3 * PIECE_MS;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // Either side of each piece's edge, and of the whole stretch's.
      for (const at of [from - 1, from, from + PIECE_MS - 1, from + PIECE_MS, from + 2 * PIECE_MS, to - 1, to]) {
        vi.setSystemTime(at);
        await w.t.run(async (ctx) => await ctx.db.insert("auditEvents", { workspaceId: w.own, actorClientId: TEXTS_GROUP_CLIENT_ID, action: "access.list", paths: [], at, details: { nodeId, added: "", removed: `user:${w.bo}:edit` } }));
      }
    } finally {
      vi.useRealTimers();
    }
    expect(await totals(w, { from, to })).toMatchObject({ ok: true, chats: 1, older: { ...none, folders: 1, removed: 5 } });
  });

  test("past the most rows one piece may read, it says so and gives no totals", async () => {
    const w = await world();
    await settle(w);
    const held = await w.t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).length);
    const add = (n: number) =>
      w.t.run(async (ctx) => {
        for (let i = 0; i < n; i++) await ctx.db.insert("auditEvents", { workspaceId: w.own, action: "file.read", paths: [], at: Date.now() });
      });
    const asked = { from: Date.now() - 60_000, to: Date.now() + PIECE_MS - 120_000 };
    await add(MAX_ROWS - held);
    expect(await totals(w, asked)).toMatchObject({ ok: true, chats: 0 });
    await add(1);
    expect(await totals(w, asked)).toEqual({ status: "changes", ok: false, why: "too_many_rows" });
  });

  test("it changes nothing, and answers nobody without the Worker's secret", async () => {
    const w = await world();
    await set(w, w.own, OLD, people([w.bo, "edit"]), TEXTS_GROUP_CLIENT_ID);
    const all = () => w.t.run(async (ctx) => JSON.stringify([await ctx.db.query("nodeAccess").collect(), await ctx.db.query("auditEvents").collect(), await ctx.db.query("textGroups").collect()]));
    const before = await all();
    await totals(w);
    expect(await all()).toBe(before);
    const refused = await ask(w, undefined, "someone-else");
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.body).not.toContain("older");
    await expect(w.t.query(internal.functions.texChatChanges.totals, { from: 1, to: 2 })).resolves.toEqual({ ok: true, changes: [] });
  });

  test("a list's change is read by who holds it", () => {
    expect(heldIn("")).toEqual(new Map());
    expect(heldIn("user:a:edit,group:g:view")).toEqual(new Map([["user:a", "edit"], ["group:g", "view"]]));
    for (const bad of [undefined, 3, "user:a", "user:a:owner", "user:a:edit,"]) expect(heldIn(bad)).toBeNull();
    const into = { ...none };
    // A group is no person, but its role is a role.
    expect(count(into, { added: "group:g:view,group:h:edit,email:e:view", removed: "group:g:edit" })).toBe(true);
    expect(into).toEqual({ ...none, added: 1, lowered: 1 });
  });
});

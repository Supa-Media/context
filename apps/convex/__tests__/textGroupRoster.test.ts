/**
 * A CHAT'S HOME NAMES THE PEOPLE ON THE APP'S NEWEST MEMBER LIST (`functions/lib/chatRoster.ts`;
 * `docs/decisions/texting-assistant/chat-homes.md`, "The newest list names the chat's people").
 *
 * Driven through the real route, `POST /agent-texts/group`, as the texting Worker calls it: a turn with the list it read,
 * and the roster form with no turn. Every number and address is made up.
 *
 * ## Sabotage record
 *
 *   `applyList` returning before it narrows                        -> "a list narrows the home's names" fails
 *   the `at < roster.at` check dropped from `applyList`            -> "an older list changes nothing" fails
 *   `namesOnTurn` answering everyone found                         -> "the newest list decides who a turn names" fails
 *   the list applied after the muted check                         -> "a muted chat's turn" fails
 *   `applyGone` ignoring `roster.at`                               -> "a report older than the list" fails
 *   `since` dropped from `applyList`                               -> "a report stands over a list" fails
 *   `off` rows not deleted                                         -> "a kept number" > "follows the list" fails
 *   `unknown` always empty                                         -> "a private id may be anybody" fails
 *   `known` always false                                           -> "a private id both lists hold" fails
 *   `keepPhones` deleting rows for a chat with a list              -> "a private id may be anybody" fails
 *   `openChatHomeMove` not asking the list                         -> "a home made by a move" fails
 *   `keepPhones` taking an entry that is no number                -> "a guest listed by a private id" fails
 *   `narrowTo` leaving the older folder and group                 -> "an older folder and its group" fails
 *   `findFolder` answering only the path the chat keeps           -> "a folder that was moved" fails
 *   `findFolder` not asking that a moved one names everybody     -> "naming only some of them" fails
 *   `findFolder` taking a deleted folder for a moved one         -> "a folder deleted at its path" fails
 *   `takeOff` not asking whether somebody leaving is on it      -> "named on another folder and not on" fails
 *   `takeOff` stopping for one leaver who is not on it          -> "does not keep the next one on" fails
 *   `takeOff` forgetting whoever a gone folder names            -> "an emptied folder" fails
 *   `takeOff` writing the chat's people back                     -> "somebody the owner took off" fails
 *   `takeOff` lowering a folder the group is not on              -> "an unrelated folder at the old path" fails
 *   `clearGuests` not keeping `guestLeft`                       -> "guest mode off keeps the list" fails
 *   `asInput` keeping a deleted account                          -> "a deleted account on the folder" fails
 *   `takeOff` not trying again with `view`                       -> "an edit grant is refused now" fails
 */

import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { openChatHomeMove } from "../functions/lib/contextMoveChatHome";
import { nodeAt } from "../functions/lib/nodes/paths";
import { setAccessRow } from "../functions/lib/nodes/setAccess";
import { nameOutsider } from "../functions/lib/textGroupGuestSync";
import { clearGuests } from "../functions/lib/textGroupGuests";
import { registerClient, seedConnectedClient, token } from "./controlPlane/fixtures.helpers";
import { addMember, asUser, captureError, createUser, createWorkspace, errorCode, seedTreeRows } from "./fixtures.helpers";
import { migrate, pinnedWorld, sessionEntry, type PinnedWorld } from "./pinnedReaders.helpers";

vi.setConfig({ testTimeout: 60_000 });

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const ADA = "+15555550100";
const BO = "+15555550111";
const CY = "+15555550122";
/** A WhatsApp member as Tex lists one whose number the app does not give. */
const PRIVATE = "lid:99887766554433";
/** No account. */
const FRIEND = "+15555550188";
const GOOD_CODE = "123456";

type T = PinnedWorld["t"];

beforeEach(() => {
  vi.stubEnv("TWILIO_ACCOUNT_SID", "AC_test_not_real");
  vi.stubEnv("TWILIO_AUTH_TOKEN", "test-token-not-real");
  vi.stubEnv("TWILIO_VERIFY_SERVICE_SID", "VA_test_not_real");
  vi.stubEnv("SITE_URL", "https://context.test");
  vi.stubEnv("CONVEX_SITE_URL", "https://context.test");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function post(t: T, body: unknown, secret = AGENT_SECRET) {
  const response = await t.fetch("/agent-texts/group", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  const text = await response.text();
  return { code: response.status, answer: (text.startsWith("{") ? JSON.parse(text) : {}) as Record<string, unknown> };
}

async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  const linked = await t.fetch("/agent-texts/link", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${AGENT_SECRET}` }, body: JSON.stringify({ phone, code }) });
  expect(((await linked.json()) as { status: string }).status).toBe("linked");
  return userId;
}

/** A turn, with the list it read when `listed` is given. */
async function turn(w: World, sender: string, participants: string[], list?: { listed: string[]; readAt: number }) {
  return (await post(w.t, { line: LINE, groupId: GROUP, sender, participants, mint: true, ...list })).answer;
}
const list = async (w: World, listed: string[], readAt: number, more: Record<string, unknown> = {}) => (await post(w.t, { line: LINE, groupId: GROUP, roster: { listed, readAt, ...more } })).answer;
const gone = async (w: World, address: string, at: number) => (await post(w.t, { line: LINE, groupId: GROUP, roster: { gone: [{ address, at }] } })).answer;

/** The pinned world, and a chat of Ada, Bo, Cy and FRIEND tagged once with no list, as a chat from before lists is. */
async function world() {
  const w = await pinnedWorld();
  await migrate(w);
  const ada = await texter(w.t, "ada", ADA);
  const bo = await texter(w.t, "bo", BO);
  const cy = await texter(w.t, "cy", CY);
  const bucket = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    if (url.host !== "verify.twilio.com") return await bucket(input, init);
    if (url.pathname.endsWith("/Verifications")) return new Response(JSON.stringify({ status: "pending" }), { status: 201 });
    return new Response(JSON.stringify({ status: "approved", valid: true }), { status: 200 });
  });
  const first = await post(w.t, { line: LINE, groupId: GROUP, sender: ADA, participants: [ADA, BO, CY, FRIEND, LINE], mint: true });
  expect(first.answer).toMatchObject({ status: "ready", minted: true });
  const chat = (await w.t.run(async (ctx) => (await ctx.db.query("textGroups").collect())[0]))!;
  return { ...w, ada, bo, cy, chatId: chat._id, home: `tex/groups/${chat.homeWords}`, t0: Date.now() - 60_000 };
}
type World = Awaited<ReturnType<typeof world>>;

/** Who the home's row names, which must be who the chat says it names. */
async function people(w: World): Promise<Id<"users">[]> {
  return await w.t.run(async (ctx) => {
    const row = await nodeAt(ctx.db, w.pinned, w.home);
    const grants = await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", row!._id)).collect();
    const named = grants.map((grant) => grant.granteeUserId as Id<"users">).sort();
    expect([...((await ctx.db.get(w.chatId))?.homeUsers ?? [])].sort()).toEqual(named);
    return named;
  });
}
const numbers = (w: World) => w.t.run(async (ctx) => (await ctx.db.query("chatGuestPhones").collect()).length);
/** What a refusal says, whole. */
const refusalOf = (error: unknown) => `${errorCode(error)}: ${String((error as Error).message)}`;
const ids = (...users: Id<"users">[]) => [...users].sort();

describe("the roster form", () => {
  test("a list narrows the home's names, and answers counts", async () => {
    const w = await world();
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toEqual({ status: "roster", outcome: "applied", people: 1, numbers: 0 });
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
  });

  test("an older list changes nothing after a newer one", async () => {
    const w = await world();
    await list(w, [ADA, CY, LINE], w.t0);
    expect(await list(w, [ADA, BO, LINE], w.t0 - 1)).toMatchObject({ outcome: "older" });
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
    // A list only narrows: someone new on it is named by the next turn.
    await list(w, [ADA, BO, CY, LINE], w.t0 + 1);
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
    await turn(w, ADA, [ADA, BO, CY, LINE], { listed: [ADA, BO, CY, LINE], readAt: w.t0 + 2 });
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
  });

  test("a report applies at its own time", async () => {
    const w = await world();
    expect(await gone(w, BO, w.t0)).toMatchObject({ outcome: "applied", people: 1 });
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
  });

  test("a report older than the list it arrives after is passed over", async () => {
    const w = await world();
    await list(w, [ADA, BO, CY, LINE], w.t0);
    expect(await gone(w, BO, w.t0 - 5_000)).toMatchObject({ outcome: "older", people: 0 });
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
  });

  test("a report stands over a list read before it, and a list read after it decides", async () => {
    const w = await world();
    await gone(w, BO, w.t0);
    await turn(w, ADA, [ADA, BO, CY, LINE], { listed: [ADA, BO, CY, LINE], readAt: w.t0 - 1_000 });
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
    await turn(w, ADA, [ADA, BO, CY, LINE], { listed: [ADA, BO, CY, LINE], readAt: w.t0 + 1_000 });
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
  });

  test("a later report stands over an earlier list", async () => {
    const w = await world();
    await gone(w, BO, w.t0);
    await turn(w, BO, [ADA, BO, CY, LINE], { listed: [ADA, BO, CY, LINE], readAt: w.t0 + 1_000 });
    expect(await people(w)).toContain(w.bo);
    await gone(w, BO, w.t0 + 2_000);
    expect(await people(w)).not.toContain(w.bo);
  });

  test("a muted chat follows its list too", async () => {
    const w = await world();
    await w.t.run(async (ctx) => await ctx.db.patch(w.chatId, { mutedAt: 1 }));
    expect(await list(w, [ADA, CY, LINE], w.t0)).toMatchObject({ people: 1, numbers: 1 });
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
  });

  test("a list with no account on it is a home that names nobody", async () => {
    const w = await world();
    expect(await list(w, [LINE], w.t0)).toMatchObject({ people: 3, numbers: 1 });
    expect(await people(w)).toEqual([]);
    const row = await w.t.run(async (ctx) => await nodeAt(ctx.db, w.pinned, w.home));
    expect(row?.access?.base).toBe("private");
  });

  test("a chat too large for a turn follows its list too", async () => {
    const w = await world();
    const crowd = Array.from({ length: 60 }, (_, n) => `+1555555${String(2000 + n)}`);
    expect(await turn(w, ADA, [ADA, CY, ...crowd, LINE], { listed: [ADA, CY, ...crowd, LINE], readAt: w.t0 })).toEqual({ status: "refused" });
    expect(await list(w, [ADA, CY, ...crowd, LINE], w.t0)).toMatchObject({ outcome: "applied", people: 1 });
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
  });

  test("a person counts as listed by a second number, by a confirmed email, and with their texting paused", async () => {
    const w = await world();
    const second = "+15555550133";
    await w.t.run(async (ctx) => {
      await ctx.db.insert("phoneSignInPauses", { userId: w.bo, pausedAt: 1 });
      const link = (await ctx.db.query("phoneLinks").withIndex("by_user", (q) => q.eq("userId", w.cy)).first())!;
      const { _id, _creationTime, ...fields } = link;
      await ctx.db.insert("phoneLinks", { ...fields, phone: second });
      await ctx.db.patch(w.ada, { emailVerificationTime: 1 });
    });
    await list(w, ["Ada@Example.invalid", BO, second, LINE], w.t0);
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
    // One of two numbers reported: listed by the other.
    await gone(w, CY, w.t0 + 1_000);
    expect(await people(w)).toContain(w.cy);
    await gone(w, "ada@example.invalid", w.t0 + 1_000);
    expect(await people(w)).toEqual(ids(w.bo, w.cy));
    await list(w, [LINE, "+15555550177"], w.t0 + 2_000);
    expect(await people(w)).toEqual([]);
  });

  test("a chat it has no row for is made none", async () => {
    const w = await world();
    const { answer } = await post(w.t, { line: LINE, groupId: "another-group", roster: { listed: [ADA, LINE], readAt: w.t0 } });
    expect(answer).toEqual({ status: "roster", outcome: "none", people: 0, numbers: 0 });
    expect(await w.t.run(async (ctx) => (await ctx.db.query("textGroups").collect()).length)).toBe(1);
  });

  test("a list that is no list, and a caller without the secret, change nothing", async () => {
    const w = await world();
    const bad = [{ listed: [], readAt: 1 }, { listed: [ADA, 7], readAt: 1 }, { listed: [ADA] }, { listed: Array(1_101).fill(ADA), readAt: 1 }, { gone: [] }, { gone: [{ address: BO }] }, { gone: [{ address: BO, at: 1 }], look: true }, [], null, "x"];
    for (const roster of bad) expect((await post(w.t, { line: LINE, groupId: GROUP, roster })).code).toBe(400);
    expect((await post(w.t, { line: LINE, groupId: GROUP, roster: { listed: [LINE], readAt: w.t0 } }, "wrong")).code).not.toBe(200);
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
  });

  test("the switch off applies nothing, and a turn names who it came with", async () => {
    const w = await world();
    await list(w, [ADA, CY, LINE], w.t0);
    await w.t.run(async (ctx) => await ctx.db.insert("featureFlags", { flagId: "tex.group-roster", mode: "off", updatedAt: 1, updatedBy: w.staff }));
    expect(await list(w, [ADA, LINE], w.t0 + 1)).toMatchObject({ outcome: "off" });
    await turn(w, ADA, [ADA, BO, CY, LINE], { listed: [ADA, LINE], readAt: w.t0 + 2 });
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
  });
});

describe("a list with an entry that is no number", () => {
  test("a private id may be anybody: a name not found stays until a list settles it", async () => {
    const w = await world();
    const unsettled = [ADA, CY, PRIVATE, LINE];
    expect(await list(w, unsettled, w.t0, { look: true })).toEqual({ status: "roster", outcome: "unsure", people: 0, numbers: 0 });
    for (const at of [0, 1]) expect(await list(w, unsettled, w.t0 + at)).toEqual({ status: "roster", outcome: "unsure", people: 0, numbers: 0 });
    // Bo and the kept number both stand, after a turn too.
    await turn(w, BO, [ADA, BO, CY, LINE], { listed: unsettled, readAt: w.t0 + 2 });
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
    expect(await numbers(w)).toBe(1);
    expect(await list(w, [ADA, BO, CY, LINE], w.t0 + 3)).toEqual({ status: "roster", outcome: "applied", people: 0, numbers: 1 });
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
  });

  test("a private id both lists hold is somebody else, and the list decides", async () => {
    const w = await world();
    expect(await list(w, [ADA, BO, CY, FRIEND, PRIVATE, LINE], w.t0)).toMatchObject({ outcome: "applied", people: 0, numbers: 0 });
    const next = [ADA, CY, PRIVATE, LINE];
    expect(await list(w, next, w.t0 + 1)).toMatchObject({ outcome: "applied", people: 1, numbers: 1 });
    await turn(w, BO, [ADA, BO, CY, LINE], { listed: next, readAt: w.t0 + 2 });
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
  });

  test("entries the app gave no id at all are never the same one", async () => {
    const w = await world();
    await list(w, [ADA, BO, CY, FRIEND, "?", LINE], w.t0);
    expect(await list(w, [ADA, CY, FRIEND, "?", LINE], w.t0 + 1)).toMatchObject({ outcome: "unsure", people: 0 });
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
  });
});

describe("a guest listed by a private id", () => {
  test("keeps the number they sign in with, and the id is never kept as one", async () => {
    const w = await world();
    const unsettled = [ADA, BO, CY, PRIVATE, LINE];
    expect(await list(w, unsettled, w.t0)).toMatchObject({ outcome: "unsure", numbers: 0 });
    // Their own turn: the app's list has the id, and the text their number.
    await turn(w, FRIEND, [ADA, BO, CY, PRIVATE, FRIEND, LINE], { listed: unsettled, readAt: w.t0 + 1 });
    expect(await numbers(w)).toBe(1);
    expect((await w.t.action(api.functions.guestPass.verify, { phone: FRIEND, code: GOOD_CODE })).status).toBe("ok");
  });
});

describe("an older folder and its group", () => {
  /** A chat from before homes, still with its folder and group: Bo on the folder, Cy in the group, Ada on both by hand. */
  async function older(w: World, kind: "shared" | "personal" = "shared") {
    const own = await createWorkspace(w.t, w.ada, "acme-old", { kind: "shared" });
    await seedTreeRows(w.t, own, ["tex/chats/blue-fox-tide/plan.md"]);
    return await w.t.run(async (ctx) => {
      const groupId = await ctx.db.insert("workspaceGroups", { workspaceId: own, name: "blue fox tide", createdBy: w.ada, createdAt: 1 });
      const folder = (await nodeAt(ctx.db, own, "tex/chats/blue-fox-tide"))!;
      const shared = await setAccessRow(ctx, {
        workspaceId: own, path: folder.path, base: "private", kind: "folder", actor: { userId: w.ada, role: "owner", clientId: "test" },
        grantees: [{ kind: "group", groupId, role: "edit" }, { kind: "user", userId: w.bo, role: "edit" }, { kind: "user", userId: w.ada, role: "view" }],
      });
      expect(shared).toMatchObject({ ok: true });
      // An edit grant from before a personal workspace's Tex folder refused them.
      if (kind === "personal") await ctx.db.patch(own, { kind });
      for (const userId of [w.cy, w.ada]) await ctx.db.insert("workspaceGroupMembers", { groupId, workspaceId: own, userId, addedBy: w.ada, addedAt: 1, ...(userId === w.cy ? { viaChat: w.chatId } : {}) });
      await ctx.db.patch(w.chatId, { workspaceId: own, boundBy: w.ada, guestGroupId: groupId, guestFolder: folder.path, guestFolderGranted: true, guestFolderUsers: [w.bo] });
      return { own, groupId, folderId: folder._id };
    });
  }
  const held = (w: World, { groupId, folderId }: Awaited<ReturnType<typeof older>>) =>
    w.t.run(async (ctx) => ({
      folder: (await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", folderId)).collect()).map((row) => String(row.granteeUserId ?? row.granteeGroupId)).sort(),
      group: (await ctx.db.query("workspaceGroupMembers").withIndex("by_group", (q) => q.eq("groupId", groupId)).collect()).map((row) => row.userId).sort(),
      chat: (await ctx.db.get(w.chatId))?.guestFolderUsers,
    }));

  test("follow the list and a report, and keep whoever the chat did not add", async () => {
    const w = await world();
    const made = await older(w);
    await list(w, [ADA, BO, CY, FRIEND, LINE], w.t0);
    expect(await held(w, made)).toEqual({ folder: [made.groupId, w.ada, w.bo].sort(), group: ids(w.ada, w.cy), chat: [w.bo] });
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0 + 1, { look: true })).toMatchObject({ people: 1 });
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0 + 1)).toMatchObject({ outcome: "applied", people: 1 });
    expect(await held(w, made)).toEqual({ folder: [made.groupId, w.ada].sort(), group: ids(w.ada, w.cy), chat: undefined });
    expect(await gone(w, CY, w.t0 + 2)).toMatchObject({ outcome: "applied", people: 1 });
    expect((await held(w, made)).group).toEqual([w.ada]);
  });

  test("lose whoever went where an edit grant is refused now", async () => {
    const w = await world();
    const made = await older(w, "personal");
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "applied", people: 1 });
    expect(await held(w, made)).toEqual({ folder: [made.groupId, w.ada].sort(), group: ids(w.ada, w.cy), chat: undefined });
  });

  test("a folder that was moved follows the list too, with another left in its place", async () => {
    for (const left of [false, true]) {
      const w = await world();
      const made = await older(w);
      await w.t.run(async (ctx) => await ctx.db.patch(w.chatId, { guestFolder: "tex/chats/first-name" }));
      if (left) await seedTreeRows(w.t, made.own, ["tex/chats/first-name/other.md"]);
      expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "applied", people: 1 });
      expect(await held(w, made)).toEqual({ folder: [made.groupId, w.ada].sort(), group: ids(w.ada, w.cy), chat: undefined });
    }
  });

  test("a deleted account on the folder, or among the people who stay, does not stop the list", async () => {
    const w = await world();
    const made = await older(w);
    const [byHand, stays] = [await createUser(w.t, "by-hand@example.invalid"), await createUser(w.t, "stays@example.invalid")];
    await w.t.run(async (ctx) => {
      for (const userId of [byHand, stays]) {
        await ctx.db.insert("nodeAccess", { workspaceId: made.own, nodeId: made.folderId, granteeKind: "user", granteeUserId: userId, role: "edit", at: 1, source: "owner" });
        await ctx.db.delete(userId);
      }
      await ctx.db.patch(w.chatId, { guestFolderUsers: [w.bo, stays] });
    });
    // A private id in the list keeps the deleted one among those who stay; Bo is told by the last list.
    await list(w, [ADA, BO, CY, FRIEND, PRIVATE, LINE], w.t0);
    await list(w, [ADA, CY, FRIEND, PRIVATE, LINE], w.t0 + 1);
    expect(await held(w, made)).toEqual({ folder: [made.groupId, w.ada].sort(), group: ids(w.ada, w.cy), chat: undefined });
  });

  test("two folders that could each be the chat's are left as they are, and the answer says so", async () => {
    const w = await world();
    const made = await older(w);
    await seedTreeRows(w.t, made.own, ["tex/chats/second/plan.md"]);
    await w.t.run(async (ctx) => {
      const second = (await nodeAt(ctx.db, made.own, "tex/chats/second"))!;
      const grantees = [{ kind: "group" as const, groupId: made.groupId, role: "edit" as const }, { kind: "user" as const, userId: w.bo, role: "edit" as const }];
      expect(await setAccessRow(ctx, { workspaceId: made.own, path: second.path, base: "private", kind: "folder", actor: { userId: w.ada, role: "owner", clientId: "test" }, grantees })).toMatchObject({ ok: true });
      await ctx.db.patch(w.chatId, { guestFolder: "tex/chats/first-name" });
    });
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
    expect((await held(w, made)).chat).toEqual([w.bo]);
  });

  const OLD = "tex/chats/first-name";
  type Grantee = [Id<"users"> | "group", "view" | "edit"];
  /** Everybody on a folder, with their role. */
  const roles = (w: World, folderId: Id<"nodes">) =>
    w.t.run(async (ctx) => Object.fromEntries((await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", folderId)).collect()).map((row) => [String(row.granteeUserId ?? "group"), row.role])));
  /** Another folder in the same workspace, with the list the owner gave it. */
  async function another(w: World, made: Awaited<ReturnType<typeof older>>, path: string, grantees: Grantee[]) {
    await seedTreeRows(w.t, made.own, [`${path}/other.md`]);
    return await w.t.run(async (ctx) => {
      const row = (await nodeAt(ctx.db, made.own, path))!;
      const named = grantees.map(([who, role]) => (who === "group" ? { kind: "group" as const, groupId: made.groupId, role } : { kind: "user" as const, userId: who, role }));
      expect(await setAccessRow(ctx, { workspaceId: made.own, path, base: "private", kind: "folder", actor: { userId: w.ada, role: "owner", clientId: "test" }, grantees: named })).toMatchObject({ ok: true });
      return row._id;
    });
  }
  /** The chat added Cy to its folder too, in this role. */
  const alsoCy = (w: World, made: Awaited<ReturnType<typeof older>>, role: "view" | "edit") =>
    w.t.run(async (ctx) => {
      await ctx.db.insert("nodeAccess", { workspaceId: made.own, nodeId: made.folderId, granteeKind: "user", granteeUserId: w.cy, role, at: 1, source: "owner" });
      await ctx.db.patch(w.chatId, { guestFolderUsers: [w.bo, w.cy] });
    });
  /** The chat's folder is somewhere else now, and no longer shared with its group when `unshared`. */
  const moveAway = (w: World, made: Awaited<ReturnType<typeof older>>, unshared = false) =>
    w.t.run(async (ctx) => {
      if (unshared) for (const grant of await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", made.folderId)).collect()) if (grant.granteeKind === "group") await ctx.db.delete(grant._id);
      await ctx.db.patch(w.chatId, { guestFolder: OLD });
    });
  /** The chat's folder is gone: deleted and still remembered at its path, or not remembered at all. */
  const drop = (w: World, made: Awaited<ReturnType<typeof older>>, how: "deleted" | "purged") =>
    w.t.run(async (ctx) => {
      for (const grant of await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", made.folderId)).collect()) await ctx.db.delete(grant._id);
      if (how === "deleted") await ctx.db.patch(made.folderId, { goneAt: 1 });
      else await ctx.db.delete(made.folderId);
    });

  test("a moved folder that loses somebody keeps every role", async () => {
    const w = await world();
    const made = await older(w);
    await alsoCy(w, made, "view");
    await moveAway(w, made);
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "applied", people: 1 });
    expect(await roles(w, made.folderId)).toEqual({ group: "edit", [w.ada]: "view", [w.cy]: "view" });
  });

  test("a folder of the owner's own is left as it is when the chat's is gone", async () => {
    for (const how of ["deleted", "purged"] as const) {
      const w = await world();
      const made = await older(w);
      await alsoCy(w, made, "edit");
      const own = await another(w, made, "tex/chats/own", [["group", "view"], [w.bo, "view"]]);
      await drop(w, made, how);
      expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
      expect(await roles(w, own)).toEqual({ group: "view", [w.bo]: "view" });
    }
  });

  test("a folder of the owner's own shared to edit, but naming only some of them, is left as it is", async () => {
    const w = await world();
    const made = await older(w);
    await alsoCy(w, made, "edit");
    const own = await another(w, made, "tex/chats/own", [["group", "edit"], [w.bo, "view"]]);
    await drop(w, made, "purged");
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
    expect(await roles(w, own)).toEqual({ group: "edit", [w.bo]: "view" });
  });

  test("a folder of the owner's own is left as it is when the chat's moved and is no longer shared", async () => {
    // Beside the chat's old path, and at it.
    for (const path of ["tex/chats/own", OLD]) {
      const w = await world();
      const made = await older(w);
      if (path !== OLD) await alsoCy(w, made, "edit");
      const own = await another(w, made, path, [["group", "view"], [w.bo, "view"]]);
      await moveAway(w, made, true);
      const real = await roles(w, made.folderId);
      expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
      expect(await roles(w, own)).toEqual({ group: "view", [w.bo]: "view" });
      expect(await roles(w, made.folderId)).toEqual(real);
      expect((await held(w, made)).chat).toContain(w.bo);
    }
  });

  test("a folder deleted at its path is no move, however like it another one is", async () => {
    const w = await world();
    const made = await older(w);
    const own = await another(w, made, "tex/chats/own", [["group", "edit"], [w.bo, "edit"]]);
    await drop(w, made, "deleted");
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
    expect(await roles(w, own)).toEqual({ group: "edit", [w.bo]: "edit" });
    expect((await held(w, made)).chat).toEqual([w.bo]);
  });

  test("somebody leaving who is named on another folder and not on the chat's is unclear", async () => {
    const w = await world();
    const made = await older(w);
    await alsoCy(w, made, "edit");
    const other = await another(w, made, "tex/chats/own", [[w.bo, "edit"]]);
    await w.t.run(async (ctx) => {
      for (const grant of await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", made.folderId)).collect()) if (grant.granteeUserId === w.bo) await ctx.db.delete(grant._id);
    });
    const real = await roles(w, made.folderId);
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
    expect(await roles(w, made.folderId)).toEqual(real);
    expect(await roles(w, other)).toEqual({ [w.bo]: "edit" });
    expect((await held(w, made)).chat).toEqual([w.bo, w.cy]);
  });

  test("somebody the owner took off, and named on another folder, does not keep the next one on", async () => {
    const w = await world();
    const made = await older(w);
    await alsoCy(w, made, "edit");
    const other = await another(w, made, "tex/chats/own", [[w.bo, "edit"]]);
    await w.t.run(async (ctx) => {
      for (const grant of await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", made.folderId)).collect()) if (grant.granteeUserId === w.bo) await ctx.db.delete(grant._id);
    });
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
    expect(await roles(w, made.folderId)).toEqual({ group: "edit", [w.ada]: "view", [w.cy]: "edit" });
    expect(await list(w, [ADA, FRIEND, LINE], w.t0 + 1)).toMatchObject({ outcome: "unsure" });
    expect(await roles(w, made.folderId)).toEqual({ group: "edit", [w.ada]: "view" });
    expect(await roles(w, other)).toEqual({ [w.bo]: "edit" });
    expect((await held(w, made)).chat).toEqual([w.bo]);
  });

  test("an emptied folder is not forgotten: whoever left while it was gone comes off when it is back", async () => {
    for (const off of [false, true]) {
      const w = await world();
      const made = await older(w);
      await alsoCy(w, made, "view");
      const chat = async () => (await w.t.run(async (ctx) => await ctx.db.get(w.chatId)))!;
      await w.t.run(async (ctx) => await ctx.db.patch(made.folderId, { goneAt: 1 }));
      const real = await roles(w, made.folderId);
      // Guest mode ending while it is gone keeps everybody the chat added.
      if (off) await w.t.run(async (ctx) => await clearGuests(ctx as MutationCtx, (await ctx.db.get(w.chatId))!));
      expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
      expect(await roles(w, made.folderId)).toEqual(real);
      if (off) expect((await chat()).guestLeft?.users).toEqual([w.bo, w.cy]);
      else expect((await chat()).guestFolderUsers).toEqual([w.bo, w.cy]);
      await w.t.run(async (ctx) => await ctx.db.patch(made.folderId, { goneAt: undefined }));
      expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0 + 1)).toMatchObject({ outcome: "applied" });
      expect(await roles(w, made.folderId)).toEqual({ group: "edit", [w.ada]: "view", ...(off ? {} : { [w.cy]: "view" }) });
      expect((await chat()).guestLeft).toBeUndefined();
      expect((await chat()).guestFolderUsers).toEqual(off ? undefined : [w.cy]);
    }
  });

  test("a new guest is put on no folder but the chat's own", async () => {
    // One that can't be the chat's, and one that could be: neither takes anybody on, or raises anybody.
    for (const role of ["view", "edit"] as const) {
      const w = await world();
      const made = await older(w);
      const own = await another(w, made, "tex/chats/own", [["group", role], [w.bo, "view"]]);
      await drop(w, made, "purged");
      const guest = await createUser(w.t, "guest@example.invalid");
      await w.t.run(async (ctx) => await nameOutsider(ctx, (await ctx.db.get(w.chatId))!, guest));
      expect(await roles(w, own)).toEqual({ group: role, [w.bo]: "view" });
      expect((await held(w, made)).chat).toEqual([w.bo]);
    }
  });

  test("a moved folder follows the list with a new one shared at the old path", async () => {
    const w = await world();
    const made = await older(w);
    const fresh = await another(w, made, OLD, [["group", "view"]]);
    await moveAway(w, made);
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "applied", people: 1 });
    expect(await roles(w, made.folderId)).toEqual({ group: "edit", [w.ada]: "view" });
    expect(await roles(w, fresh)).toEqual({ group: "view" });
  });

  test("a new folder shared to edit at the old path makes it unclear, and nobody is moved", async () => {
    const w = await world();
    const made = await older(w);
    const fresh = await another(w, made, OLD, [["group", "edit"]]);
    await moveAway(w, made);
    const real = await roles(w, made.folderId);
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
    expect(await roles(w, made.folderId)).toEqual(real);
    expect(await roles(w, fresh)).toEqual({ group: "edit" });
    expect((await held(w, made)).chat).toEqual([w.bo]);
  });

  test("somebody the owner took off, or lowered, stays that way when another leaves", async () => {
    for (const cy of ["off", "view"] as const) {
      const w = await world();
      const made = await older(w);
      await alsoCy(w, made, "view");
      if (cy === "off") {
        await w.t.run(async (ctx) => {
          for (const grant of await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", made.folderId)).collect()) if (grant.granteeUserId === w.cy) await ctx.db.delete(grant._id);
        });
      }
      expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "applied", people: 1 });
      expect(await roles(w, made.folderId)).toEqual({ group: "edit", [w.ada]: "view", ...(cy === "view" ? { [w.cy]: "view" } : {}) });
    }
  });

  test("a new guest goes on the chat's folder, and nobody else's role there changes", async () => {
    const w = await world();
    const made = await older(w);
    await alsoCy(w, made, "view");
    const guest = await createUser(w.t, "guest@example.invalid");
    await w.t.run(async (ctx) => await nameOutsider(ctx, (await ctx.db.get(w.chatId))!, guest));
    expect(await roles(w, made.folderId)).toEqual({ group: "edit", [w.ada]: "view", [w.bo]: "edit", [w.cy]: "view", [guest]: "edit" });
    expect((await held(w, made)).chat).toEqual([w.bo, w.cy, guest]);
  });

  test("the chat's folder with the group taken off it, beside another shared with the group, is never passed over in silence", async () => {
    const w = await world();
    const made = await older(w);
    const other = await another(w, made, "tex/chats/own", [["group", "edit"], [w.bo, "edit"]]);
    await w.t.run(async (ctx) => {
      for (const grant of await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", made.folderId)).collect()) if (grant.granteeKind === "group") await ctx.db.delete(grant._id);
    });
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
    expect(await roles(w, made.folderId)).toEqual({ [w.ada]: "view", [w.bo]: "edit" });
    expect(await roles(w, other)).toEqual({ group: "edit", [w.bo]: "edit" });
    expect((await held(w, made)).chat).toEqual([w.bo]);
  });

  test("the chat's own folder is the one that changes, whoever else the owner shares another with", async () => {
    const w = await world();
    const made = await older(w);
    const other = await another(w, made, "tex/chats/own", [["group", "edit"], [w.bo, "edit"]]);
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "applied" });
    expect(await roles(w, made.folderId)).toEqual({ group: "edit", [w.ada]: "view" });
    expect(await roles(w, other)).toEqual({ group: "edit", [w.bo]: "edit" });
  });

  test("an unrelated folder at the old path keeps every role, in a personal workspace too", async () => {
    for (const named of [false, true]) {
      const w = await world();
      const made = await older(w);
      const mine: Grantee[] = [[w.ada, "edit"], ...(named ? [[w.bo, "edit"] as Grantee] : [])];
      const other = await another(w, made, OLD, mine);
      await w.t.run(async (ctx) => await ctx.db.patch(made.own, { kind: "personal" }));
      await moveAway(w, made);
      if (named) await drop(w, made, "purged");
      const answer = await list(w, [ADA, CY, FRIEND, LINE], w.t0);
      expect(await roles(w, other)).toEqual({ [w.ada]: "edit", ...(named ? { [w.bo]: "edit" } : {}) });
      if (named) expect(answer).toMatchObject({ outcome: "unsure" });
      else {
        expect(answer).toMatchObject({ outcome: "applied" });
        expect(await roles(w, made.folderId)).toEqual({ group: "view", [w.ada]: "view" });
      }
    }
  });

  test("guest mode off keeps the list when the folder can't be told, and a later list still takes them off", async () => {
    const w = await world();
    const made = await older(w);
    await alsoCy(w, made, "edit");
    await moveAway(w, made, true);
    const clear = async () => await w.t.run(async (ctx) => await clearGuests(ctx as MutationCtx, (await ctx.db.get(w.chatId))!));
    const left = async () => await w.t.run(async (ctx) => (await ctx.db.get(w.chatId))!);
    await clear();
    const real = await roles(w, made.folderId);
    expect(real).toEqual({ [w.ada]: "view", [w.bo]: "edit", [w.cy]: "edit" });
    expect(await left()).toMatchObject({ guestLeft: { workspaceId: made.own, path: OLD, groupId: made.groupId, users: [w.bo, w.cy] } });
    expect((await left()).guestFolder).toBeUndefined();
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
    expect(await roles(w, made.folderId)).toEqual(real);
    // The owner shares it with the group again, so it is plain: everybody the chat added comes off.
    await w.t.run(async (ctx) => {
      await ctx.db.insert("nodeAccess", { workspaceId: made.own, nodeId: made.folderId, granteeKind: "group", granteeGroupId: made.groupId, role: "edit", at: 1, source: "owner" });
    });
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0 + 1)).toMatchObject({ outcome: "applied" });
    expect(await roles(w, made.folderId)).toEqual({ group: "edit", [w.ada]: "view" });
    expect((await left()).guestLeft).toBeUndefined();
  });

  test("guest mode off keeps nothing when the folder is plain", async () => {
    const w = await world();
    const made = await older(w);
    await w.t.run(async (ctx) => await clearGuests(ctx as MutationCtx, (await ctx.db.get(w.chatId))!));
    expect(await roles(w, made.folderId)).toEqual({ group: "edit", [w.ada]: "view" });
    expect((await w.t.run(async (ctx) => await ctx.db.get(w.chatId)))!.guestLeft).toBeUndefined();
  });

  test("a chat with no group recorded, whose folder moved, is unclear", async () => {
    const w = await world();
    const made = await older(w);
    await moveAway(w, made);
    await w.t.run(async (ctx) => await ctx.db.patch(w.chatId, { guestGroupId: undefined }));
    const real = await roles(w, made.folderId);
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
    expect(await roles(w, made.folderId)).toEqual(real);
    expect((await held(w, made)).chat).toEqual([w.bo]);
  });

  test("a moved folder no longer shared with the group is left as it is, and the answer says so", async () => {
    const w = await world();
    const made = await older(w);
    await w.t.run(async (ctx) => {
      for (const grant of await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", made.folderId)).collect()) if (grant.granteeKind === "group") await ctx.db.delete(grant._id);
      await ctx.db.patch(w.chatId, { guestFolder: "tex/chats/first-name" });
    });
    expect(await list(w, [ADA, CY, FRIEND, LINE], w.t0)).toMatchObject({ outcome: "unsure" });
    expect((await held(w, made)).chat).toEqual([w.bo]);
  });

  test("are counted by the read-only form with no home at all", async () => {
    const w = await world();
    await older(w);
    await w.t.run(async (ctx) => {
      await ctx.db.patch(w.chatId, { homeWords: undefined, homeUsers: undefined });
      for (const row of await ctx.db.query("chatGuestPhones").collect()) await ctx.db.delete(row._id);
    });
    expect((await post(w.t, { roster: { chats: true } })).answer.keys).toHaveLength(1);
    expect(await list(w, [ADA, LINE], w.t0, { look: true })).toMatchObject({ people: 2 });
  });
});

describe("a turn with the list it read", () => {
  test("the newest list decides who a turn names, its sender included", async () => {
    const w = await world();
    await list(w, [ADA, CY, LINE], w.t0);
    // The Worker counts the sender among the turn's people whatever the app's list says.
    await turn(w, BO, [ADA, BO, CY, LINE], { listed: [ADA, CY, LINE], readAt: w.t0 + 1_000 });
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
    // The same for a turn that read no list.
    await turn(w, BO, [ADA, BO, CY, LINE]);
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
  });

  test("and does so when the turn is the first to bring it", async () => {
    const w = await world();
    await turn(w, BO, [ADA, BO, CY, LINE], { listed: [ADA, CY, LINE], readAt: w.t0 });
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
  });

  test("a turn keeps the numbers the list holds, its sender's included", async () => {
    const w = await world();
    await list(w, [ADA, BO, CY, LINE], w.t0);
    expect(await numbers(w)).toBe(0);
    await turn(w, FRIEND, [ADA, BO, CY, FRIEND, LINE], { listed: [ADA, BO, CY, LINE], readAt: w.t0 + 1 });
    expect(await numbers(w)).toBe(0);
  });

  test("a muted chat's turn, and a command's, apply the list all the same", async () => {
    const w = await world();
    await w.t.run(async (ctx) => await ctx.db.patch(w.chatId, { mutedAt: 1 }));
    expect(await turn(w, ADA, [ADA, CY, LINE], { listed: [ADA, CY, LINE], readAt: w.t0 })).toEqual({ status: "muted" });
    expect(await people(w)).toEqual(ids(w.ada, w.cy));
    await post(w.t, { line: LINE, groupId: GROUP, sender: ADA, participants: [ADA, LINE], command: { kind: "stop" }, listed: [ADA, LINE], readAt: w.t0 + 1 });
    expect(await people(w)).toEqual([w.ada]);
  });

  test("someone new on the list is named by their first turn", async () => {
    const w = await world();
    const di = await texter(w.t, "di", "+15555550144");
    await turn(w, ADA, [ADA, BO, CY, "+15555550144", LINE], { listed: [ADA, BO, CY, "+15555550144", LINE], readAt: w.t0 });
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy, di));
  });
});

describe("a kept number", () => {
  test("follows the list, and so does a texted code", async () => {
    const w = await world();
    expect(await numbers(w)).toBe(1);
    expect(await list(w, [ADA, BO, CY, LINE], w.t0)).toMatchObject({ people: 0, numbers: 1 });
    expect(await w.t.action(api.functions.guestPass.verify, { phone: FRIEND, code: GOOD_CODE })).toEqual({ status: "unavailable" });
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
  });

  test("follows a report too, with the account it made", async () => {
    const w = await world();
    await list(w, [ADA, BO, CY, FRIEND, LINE], w.t0);
    expect(await numbers(w)).toBe(1);
    expect((await w.t.action(api.functions.guestPass.verify, { phone: FRIEND, code: GOOD_CODE })).status).toBe("ok");
    expect(await people(w)).toHaveLength(4);
    // Their light account goes with the number.
    expect(await gone(w, FRIEND, w.t0 + 1_000)).toMatchObject({ people: 1, numbers: 1 });
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
  });
});

describe("the home's notes", () => {
  test("the home's notes follow the names on it, in the app and by an AI connection", async () => {
    const w = await world();
    const path = `${w.home}/flights.md`;
    await seedTreeRows(w.t, w.pinned, [path]);
    const own = await w.t.run(async (ctx) => (await ctx.db.query("workspaces").withIndex("by_slug", (q) => q.eq("slug", "cy")).unique())!._id);
    // A home's names reach an AI connection of a member of the workspace homes are kept in: Cy is one, Bo is not.
    await addMember(w.t, w.pinned, w.cy, "member", w.staff);
    const connection = token("roster_cy");
    await registerClient(w.t, "mcp_client_roster");
    await seedConnectedClient(w.t, { workspaceId: own, userId: w.cy, clientId: "mcp_client_roster", accessToken: connection, scopes: ["context:read", "context:write"] });
    // What every read and every save of a shared note asks first (`shares.ts`).
    const may = async (userId: Id<"users">) => (await w.t.query(internal.functions.shares.authorizeGrantRead, { userId, workspaceId: w.pinned, path }))?.canEdit;
    const read = () => asUser(w.t, w.bo).action(api.functions.shares.readGrantedNote, { workspaceId: w.pinned, path });
    const save = () => asUser(w.t, w.bo).action(api.functions.shares.writeGrantedNote, { workspaceId: w.pinned, path, text: "# Flights\n\nchanged\n", expectedEtag: "the-version-they-opened" });
    const home = await w.t.run(async (ctx) => (await nodeAt(ctx.db, w.pinned, w.home))!.noteId);
    const reaches = async () => ((await sessionEntry(w, connection))?.grantedNames ?? []).some((name) => name.startsWith(`#${home}`));

    expect(await may(w.bo)).toBe(true);
    expect(await reaches()).toBe(true);
    // Named, they get as far as the store, which this world has none of; not named, they hear what anybody else does.
    const stranger = refusalOf(await captureError(() => asUser(w.t, w.tess).action(api.functions.shares.readGrantedNote, { workspaceId: w.pinned, path })));
    expect(refusalOf(await captureError(read))).not.toBe(stranger);
    expect(refusalOf(await captureError(save))).not.toBe(stranger);
    await list(w, [ADA, LINE], w.t0);
    expect(await may(w.bo)).toBeUndefined();
    expect(await reaches()).toBe(false);
    expect(refusalOf(await captureError(read))).toBe(stranger);
    expect(refusalOf(await captureError(save))).toBe(stranger);
    expect(await may(w.ada)).toBe(true);
  });
});

describe("a home made by a move", () => {
  test("names whom the newest list holds, its sponsor included", async () => {
    const w = await world();
    const made = async () =>
      await w.t.run(async (ctx) => {
        const own = (await ctx.db.query("workspaces").withIndex("by_slug", (q) => q.eq("slug", "ada")).unique())!._id;
        // A chat from before homes: a guest folder, and no home yet.
        await ctx.db.patch(w.chatId, { homeWords: undefined, homeUsers: undefined, workspaceId: own, guestFolder: "chats/old", guestFolderUsers: [w.bo, w.cy], sponsorId: w.ada });
        expect(await openChatHomeMove(ctx, w.chatId)).toHaveProperty("moveId");
        return [...((await ctx.db.get(w.chatId))?.homeUsers ?? [])].sort();
      });
    expect(await made()).toEqual(ids(w.ada, w.bo, w.cy));
    await list(w, [CY, LINE], w.t0);
    expect(await made()).toEqual([w.cy]);
  });
});

describe("the read-only form", () => {
  test("counts names and kept numbers no longer listed, muted or not, and changes nothing", async () => {
    const w = await world();
    await w.t.run(async (ctx) => await ctx.db.patch(w.chatId, { mutedAt: 1 }));
    const before = await w.t.run(async (ctx) => await ctx.db.get(w.chatId));
    expect(await list(w, [ADA, CY, LINE], w.t0, { look: true })).toEqual({ status: "roster", outcome: "applied", people: 1, numbers: 1 });
    expect(await list(w, [ADA, BO, CY, FRIEND, LINE], w.t0, { look: true })).toMatchObject({ people: 0, numbers: 0 });
    expect(await w.t.run(async (ctx) => await ctx.db.get(w.chatId))).toEqual(before);
    expect(await people(w)).toEqual(ids(w.ada, w.bo, w.cy));
    expect(await numbers(w)).toBe(1);
  });

  test("lists the chats that name somebody or keep a number, by key alone", async () => {
    const w = await world();
    await w.t.run(async (ctx) => await ctx.db.insert("textGroups", { groupKey: "d".repeat(64), lastSeenAt: 1 }));
    const { answer } = await post(w.t, { roster: { chats: true } });
    const key = await w.t.run(async (ctx) => (await ctx.db.get(w.chatId))!.groupKey);
    expect(answer).toEqual({ status: "chats", keys: [key] });
  });

  test("names a chat's workspaces by id alone, and changes nothing", async () => {
    const w = await world();
    const before = await w.t.run(async (ctx) => await ctx.db.get(w.chatId));
    const ask = (key: unknown, secret?: string) => post(w.t, { roster: { workspacesOf: key } }, secret);
    expect(await ask(before!.groupKey)).toEqual({ code: 200, answer: { status: "workspaces", ids: [w.pinned] } });
    expect(await ask("d".repeat(64))).toEqual({ code: 200, answer: { status: "workspaces", ids: [] } });
    for (const odd of ["", "d".repeat(63), "D".repeat(64), 7, null, [before!.groupKey]]) expect((await ask(odd)).code).toBe(400);
    expect((await ask(before!.groupKey, "wrong-secret")).code).toBe(401);
    expect(await w.t.run(async (ctx) => await ctx.db.get(w.chatId))).toEqual(before);
  });

  test("nothing kept or answered holds a number or an email", async () => {
    const w = await world();
    await list(w, [ADA, "ada@example.invalid", CY, LINE], w.t0);
    await gone(w, CY, w.t0 + 1);
    const kept = JSON.stringify((await w.t.run(async (ctx) => await ctx.db.get(w.chatId)))?.roster);
    for (const said of [ADA, CY, LINE]) expect(kept).not.toContain(said.slice(2));
    expect(kept).not.toContain("example");
  });
});

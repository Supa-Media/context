/**
 * A Tex group chat's sign-in for a switched person: minted through the texting Worker's routes, kept by the person's own
 * object behind the gateway's real door, saying exactly what Convex says of the same token, and put again when the chat
 * changes (`functions/lib/accessHandOff/{chatConnection,chatRows,chatMint}.ts`). Every value is fake.
 *
 * Sabotage, each confirmed to fail here: a `cat_` token for a switched person; the holder read before it is known; a
 * token handed out that the object refused; the object asked once; the connection left in the answer; `readers` not
 * carried; an earlier token's own end not kept; a token past its time asked for; `tellChat` skipped at a mute, a start, a
 * level, somebody new or gone, a phone paused or let in again, or a removed grant; an end the object has nothing for
 * taken as done; the first failure ending the rest; a chat with no home put; a removed account's chat connection left.
 */
import { sessionSaid } from "./tokenSession.helpers";
import { afterEach, expect, test, vi } from "vitest";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { hashToken } from "../functions/lib/crypto";
import { tellHeld } from "../functions/lib/accessHandOff/chatTell";
import { chatConnectionId } from "../functions/lib/accessHandOff/chatTokens";
import { takeAwaySteps } from "../functions/lib/accessHandOff/takeAway";
import { lockOutPhone } from "../functions/signInAlerts";
import { consoleWorld } from "./consoleWorld.helpers";
import { addMember, asUser, createUser, createWorkspace, gatewayPost } from "./fixtures.helpers";
import { AGENT_SECRET, agentPost, linkPhone } from "./routines.helpers";

const PUT = "person.connections.put";
const LINE = "+15555550001";
const ALICE = "+15555550100";
const BO = "+15555550111";
const GUEST = "+15555550133";
const GROUP = "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F";

vi.setConfig({ testTimeout: 60_000 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type Row = { workspaceId: string; homeOnly?: true; setupOnly?: true; readers?: { userId: string; role: string }[]; people?: unknown[]; role: string };
type ChatSession = { workspaces: Row[]; texChatId: string; texTaggerId?: string; clientId: string; actorUserId: string; expiresAt: number; defaultWorkspaceId: string };

/** Alice, switched, and Bo, who is not, in one shared workspace and one chat; `pinned` gives the chat a home. */
async function world({ pinned = true } = {}) {
  const w = await consoleWorld();
  vi.stubEnv("AGENT_WORKER_SECRET", AGENT_SECRET);
  vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid");
  const bo = await createUser(w.t, "bo@example.invalid");
  await createWorkspace(w.t, bo, "bo-made-up");
  await addMember(w.t, w.shared, bo, "editor");
  await linkPhone(w.t, w.alice, ALICE);
  await linkPhone(w.t, bo, BO);
  const staff = await createUser(w.t, "staff@example.invalid");
  const pin = pinned ? await createWorkspace(w.t, staff, PINNED_CONTEXT_SLUG, { kind: "shared" }) : null;
  const turn = async (sender = ALICE, participants = [ALICE, BO, LINE], extra: Record<string, unknown> = {}) => await agentPost(w.t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender, participants, mint: true, ...extra });
  const tokenOf = async (...args: Parameters<typeof turn>) => String((await turn(...args)).body.accessToken);
  const kept = async (token: string) => (await w.sessionOf(token)) as unknown as ChatSession | null;
  const convexSays = async (accessToken: string) => ((await (await sessionSaid(w.t, { accessToken })).json()) as { session: ChatSession | null }).session;
  /** Every queued telling, tried now. */
  const told = async () => {
    for (const job of await w.t.run((ctx) => ctx.db.query("accessTakeAways").collect())) await w.t.action(internal.functions.accessTakeAway.run, { id: job._id, attempt: job.attempt });
    return await w.t.run((ctx) => ctx.db.query("accessTakeAways").collect());
  };
  return { ...w, bo, pin, turn, tokenOf, kept, convexSays, told };
}
const plain = (rows: Row[]) => rows.map(({ readers: _readers, ...row }) => row);

test("a turn's sign-in is its asker's object's, and says what Convex says of the same token", async () => {
  const { alice, bo, shared, pin, personal, turn, kept, convexSays } = await world();
  const { status, body } = await turn(ALICE, undefined, { named: ["object-push"] });
  expect(status).toBe(200);
  expect(body).toMatchObject({ status: "ready", minted: true, reach: ["object-push"] });
  expect(body).not.toHaveProperty("kept");
  const token = String(body.accessToken);
  expect(token.startsWith(`cat1.${personal}.`)).toBe(true);
  const session = (await kept(token))!;
  const said = (await convexSays(token))!;
  expect(session.workspaces.map((row) => row.workspaceId)).toEqual([String(pin), String(shared)]);
  expect(plain(session.workspaces)).toEqual(said.workspaces);
  for (const field of ["clientId", "actorUserId", "texChatId", "texTaggerId", "expiresAt", "defaultWorkspaceId"] as const) expect(session[field], field).toEqual(said[field]);
  expect(session.texTaggerId).toBe(alice);
  // Judged person by person, so nobody else is named as a reader.
  expect(session.workspaces[1]).toMatchObject({ people: [{ userId: alice }, { userId: bo }] });
  expect(session.workspaces[1]!.readers).toBeUndefined();
});

test("a chat whose person's object decides nothing yet is given no token", async () => {
  const { turn, ops } = await world();
  const { status, body } = await turn(BO);
  expect(status).toBe(503);
  expect(body).toEqual({ error: "connection_not_kept" });
  expect(ops()).not.toContain(PUT);
});

test("a chat with a guest says who each workspace is read for", async () => {
  const { t, alice, shared, turn, kept, convexSays, owner } = await world();
  await t.run((ctx) => ctx.db.insert("workspaceInvitations", { workspaceId: shared, inviteeKind: "phone", invitee: GUEST, token: "made-up", role: "member", status: "pending", invitedBy: owner, createdAt: Date.now(), expiresAt: Date.now() + 86_400_000 }));
  const { body } = await turn(ALICE, [ALICE, BO, GUEST, LINE], { named: ["object-push"] });
  const session = (await kept(String(body.accessToken)))!;
  expect(session.workspaces[1]).toMatchObject({ workspaceId: shared, readers: [{ userId: alice, role: "member" }] });
  expect(plain(session.workspaces)).toEqual((await convexSays(String(body.accessToken)))!.workspaces);
});

test("with no pinned workspace the chat's one workspace is kept, read for everybody in it", async () => {
  const { alice, bo, shared, tokenOf, kept, convexSays } = await world({ pinned: false });
  const token = await tokenOf();
  const session = (await kept(token))!;
  expect(session.workspaces).toHaveLength(1);
  expect(session.workspaces[0]).toMatchObject({ workspaceId: shared, role: "member", readers: [{ userId: alice, role: "member" }, { userId: bo, role: "editor" }] });
  expect(plain(session.workspaces)).toEqual((await convexSays(token))!.workspaces);
});

test("the chat's own home sign-in is its sponsor's object's", async () => {
  const { t, tokenOf, pin, kept, convexSays } = await world();
  await tokenOf();
  const { body } = await agentPost(t, "/agent-texts/group/home-session", { line: LINE, groupId: GROUP });
  expect(Object.keys(body).sort()).toEqual(["accessToken", "expiresAt", "status"]);
  const session = (await kept(String(body.accessToken)))!;
  expect(session.workspaces.map((row) => row.workspaceId)).toEqual([String(pin)]);
  expect(session.workspaces).toEqual((await convexSays(String(body.accessToken)))!.workspaces);
});

test("no token is handed out that the object did not take, and one that failed once is", async () => {
  const { t, fail, turn, tokenOf, kept } = await world();
  fail([PUT]);
  expect(await turn()).toEqual({ status: 503, body: { error: "connection_not_kept" } });
  fail([]);
  const through = globalThis.fetch;
  let failed = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (failed === 0 && new Headers(init.headers).get("x-tex-call")?.includes(PUT)) {
      failed += 1;
      throw new Error("cut off");
    }
    return await through(url, init);
  });
  expect(await kept(await tokenOf())).not.toBeNull();
  expect(failed).toBe(1);
  fail([PUT]);
  expect((await agentPost(t, "/agent-texts/group/home-session", { line: LINE, groupId: GROUP })).status).toBe(503);
});

test("muting the chat ends every token its turns still hold", async () => {
  const { tokenOf, turn, kept, told } = await world();
  const first = await tokenOf();
  const second = await tokenOf();
  const before = (await kept(first))!;
  expect(before.expiresAt).toBeLessThanOrEqual((await kept(second))!.expiresAt);
  await turn(BO, undefined, { mint: false, command: { kind: "stop" } });
  expect(await told()).toEqual([]);
  expect(await kept(first)).toBeNull();
  expect(await kept(second)).toBeNull();
});

test("somebody new in the chat is judged by at once, by a turn already running too", async () => {
  const { t, shared, alice, bo, tokenOf, kept, told, convexSays } = await world();
  const running = await tokenOf(ALICE, undefined, { named: ["object-push"] });
  const ends = (await kept(running))!.expiresAt;
  const cy = await createUser(t, "cy@example.invalid");
  await createWorkspace(t, cy, "cy-made-up");
  await linkPhone(t, cy, "+15555550144");
  await addMember(t, shared, cy, "member");
  await tokenOf(BO, [ALICE, BO, "+15555550144", LINE]);
  expect((await kept(running))!.workspaces[1]!.people).toHaveLength(2);
  expect(await told()).toEqual([]);
  const now = (await kept(running))!;
  expect((now.workspaces[1]!.people as { userId: string }[]).map((person) => person.userId).sort()).toEqual([alice, bo, cy].map(String).sort());
  expect(now.workspaces).toEqual((await convexSays(running))!.workspaces);
  expect(now.expiresAt).toBe(ends);
});

test("a token past its time is not waited for", async () => {
  const { t, tokenOf, turn, told } = await world();
  await tokenOf();
  const grant = (await t.run((ctx) => ctx.db.query("oauthGrants").collect())).find((row) => row.texGroup !== undefined)!;
  await t.run(async (ctx) => await ctx.db.insert("textsEarlierTokens", { grantId: grant._id, hashedAccessToken: await hashToken("long gone"), expiresAt: Date.now() - 1 }));
  await turn(ALICE, undefined, { mint: false, command: { kind: "stop" } });
  expect(await told()).toEqual([]);
});

test("a chat stopped and started again reads on with the same token, by a word or by a level", async () => {
  const { tokenOf, turn, kept, told, convexSays } = await world();
  const token = await tokenOf();
  for (const again of [{ kind: "start" }, { kind: "speaks_up", level: "followAlong" }]) {
    await turn(ALICE, undefined, { mint: false, command: { kind: "stop" } });
    expect(await told()).toEqual([]);
    expect(await kept(token)).toBeNull();
    await turn(ALICE, undefined, { mint: false, command: again });
    expect(await told()).toEqual([]);
    expect((await kept(token))?.workspaces).toEqual((await convexSays(token))!.workspaces);
  }
});

test("a chat's grant removed in the app ends every turn it signed in", async () => {
  const { t, alice, tokenOf, kept, told } = await world({ pinned: false });
  const [first, second] = [await tokenOf(), await tokenOf()];
  const grant = (await t.run((ctx) => ctx.db.query("oauthGrants").collect())).find((row) => row.texGroup !== undefined)!;
  expect(await asUser(t, alice as Id<"users">).mutation(api.functions.grants.revokeGrant, { grantId: grant._id })).toEqual({ revoked: true });
  expect(await told()).toEqual([]);
  expect([await kept(first), await kept(second)]).toEqual([null, null]);
});

test("the turn of somebody who left the chat ends", async () => {
  const { t, tokenOf, kept, told, convexSays } = await world();
  // Bo's turn first, so the chat stands on Bo and not on Alice.
  await tokenOf(BO);
  const running = await tokenOf(ALICE, undefined, { named: ["object-push"] });
  expect(await kept(running)).not.toBeNull();
  await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, roster: { readAt: Date.now() + 1_000, listed: [BO, LINE] } });
  expect(await told()).toEqual([]);
  expect([await kept(running), await convexSays(running)]).toEqual([null, null]);
});

test("a chat whose home is gone reads nothing", async () => {
  const { t, tokenOf, turn, kept, told } = await world();
  const token = await tokenOf();
  await t.run(async (ctx) => await ctx.db.patch((await ctx.db.query("textGroups").first())!._id, { homeWords: undefined }));
  await turn(ALICE, undefined, { mint: false, command: { kind: "stop" } });
  await turn(ALICE, undefined, { mint: false, command: { kind: "start" } });
  expect(await told()).toEqual([]);
  expect(await kept(token)).toBeNull();
});

test("one person's object that does not answer keeps nobody else's from being told", async () => {
  const token = (personal: string) => ({ personal: personal as Id<"workspaces">, hash: personal.repeat(32), expiresAt: 1 });
  const put: string[] = [];
  const revoked: string[] = [];
  const tell = (names: string[]) =>
    tellHeld(names.map(token), async ({ personal }) => ({ at: 5, row: String(personal) === "c" ? null : { personal } }), (personal) =>
      String(personal) === "x" ? null : { put: async () => (String(personal) === "a" ? Promise.reject(new Error("down")) : (put.push(personal), {})), revoke: async (id, at) => (revoked.push(`${id} ${at}`), { revoked: true }) },
    );
  expect(await tell(["a", "x", "b", "c"])).toBe(false);
  expect(put).toEqual(["b"]);
  expect(revoked).toEqual([`${chatConnectionId("c".repeat(32))} 5`]);
  expect(await tell(["b", "c"])).toBe(true);
});

test("a phone stopped from signing in ends what the chat reads for that person, on others' turns too", async () => {
  const { t, bo, shared, tokenOf, kept, told } = await world();
  // Nobody asked for this one: it reads what the whole chat shares, Bo with it.
  const token = await tokenOf(ALICE, undefined, { routine: true });
  expect((await kept(token))!.workspaces.map((row) => row.workspaceId)).toContain(String(shared));
  await t.run((ctx) => lockOutPhone(ctx as never, bo));
  await told();
  expect((await kept(token))!.workspaces.map((row) => row.workspaceId)).not.toContain(String(shared));
  // Let in again, the same turn reads on.
  await asUser(t, bo).mutation(api.functions.signInAlerts.resumePhoneSignIn, {});
  await told();
  expect((await kept(token))!.workspaces.map((row) => row.workspaceId)).toContain(String(shared));
});

test("and where the chat works on one workspace, a turn ends whole once somebody it is read for stops theirs", async () => {
  const { t, bo, shared, tokenOf, kept, told } = await world({ pinned: false });
  const token = await tokenOf();
  // Not whoever the chat was first bound by.
  await t.run(async (ctx) => await ctx.db.patch((await ctx.db.query("textGroups").first())!._id, { boundBy: bo, workspaceId: shared }));
  await t.run((ctx) => lockOutPhone(ctx as never, bo));
  await told();
  expect(await kept(token)).toBeNull();
});

test("an end told before its sign-in arrives is asked again until it lands", async () => {
  const { t, tokenOf, turn, kept, told } = await world();
  const token = await tokenOf();
  // A second turn's token, minted and still on its way to the object.
  const grant = (await t.run((ctx) => ctx.db.query("oauthGrants").collect())).find((row) => row.texGroup !== undefined)!;
  await t.run(async (ctx) => await ctx.db.insert("textsEarlierTokens", { grantId: grant._id, hashedAccessToken: await hashToken("made up"), expiresAt: Date.now() + 600_000 }));
  await turn(ALICE, undefined, { mint: false, command: { kind: "stop" } });
  const left = await told();
  expect(left.map((job) => job.kind)).toEqual(["chat"]);
  // The other one ended all the same.
  expect(await kept(token)).toBeNull();
});

test("an account being removed ends its chats' sign-ins in its object", async () => {
  const { t, alice, personal, tokenOf } = await world();
  const token = await tokenOf();
  const steps = await t.run((ctx) => takeAwaySteps(ctx as never, { kind: "account", userId: alice as Id<"users"> }));
  const mine = steps.find((step) => step.scope === "person" && step.workspaceId === personal);
  expect(mine).toMatchObject({ grantIds: expect.arrayContaining([chatConnectionId(await hashToken(token))]) });
});

test("ATTACK: a group chat's sign-in starts no run on a computer: one would read as its person's own texts", async () => {
  const w = await world();
  const token = await w.tokenOf();
  expect(await w.kept(token)).not.toBeNull();
  const machineId = await w.t.run((ctx) => ctx.db.insert("texMachines", { workspaceId: w.personal, ownerId: w.alice, name: "a-laptop", os: "macos", publicKey: "A".repeat(43), hashedGrant: "0".repeat(64), status: "active", createdAt: Date.now() }));
  const answer = await gatewayPost(w.t, "/gateway/machines/run-grant", { parentToken: token, machineId, runId: `run_${"a".repeat(24)}`, expiresAt: Date.now() + 600_000 });
  expect(answer.status).toBe(401);
  expect(await w.t.run((ctx) => ctx.db.query("texMachineRunGrants").collect())).toEqual([]);
});

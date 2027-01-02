/**
 * Tokens bounded to one piece of work (a seat run, one part of a job on a computer, a bot's helper) for a switched
 * person: minted through the real routes, kept by the person's own object behind the gateway's real door, and answered
 * from the one list of workspaces that object keeps (`functions/lib/accessHandOff/boundMint.ts`). Every value is fake.
 *
 * Sabotage, each confirmed to fail here: a token Convex answers for a switched person; a token handed out that no
 * object kept; its row left behind; `endBound` left out of a helper's end or of a run's; `endRunsOn` left out of either
 * deletion; a mail run not given back; a helper's end not a whole number.
 */
import { afterEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { finalizeWorkspaceDeletion } from "../functions/lib/account/finalizeWorkspaceDeletion";
import { deletePersonalRows } from "../functions/lib/account/personalRows";
import { hashToken } from "../functions/lib/crypto";
import { consoleWorld } from "./consoleWorld.helpers";
import { registerClient, seedConnectedClient } from "./controlPlane/fixtures.helpers";
import { gatewayPost } from "./fixtures.helpers";
import { wholeObject } from "./workspaceObjectWorld.helpers";
import { AGENT_SECRET, agentPost, linkPhone } from "./routines.helpers";

const KEEP = "person.bound.keep";
const REVOKE = "person.connections.revoke";
const BOT = `cat_${"b".repeat(40)}`;
const RUN_ID = `run_${"a".repeat(24)}`;
const HELPER = { helperId: "hlp_0123456789abcdef", bot: "made-up-bot", botName: "Made Up", name: "Claude", mail: "claude-via-made-up", note: "bots/made-up-bot/helpers/x.md" };

vi.setConfig({ testTimeout: 60_000 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type Full = { clientId: string; clientName: string; grantId: string; scopes: string[]; defaultWorkspaceId: string; workspaces: { workspaceId: string; role: string }[]; seatRun?: { asks: unknown[] }; helper?: { helperId: string } };

async function world() {
  const w = await consoleWorld();
  vi.stubEnv("AGENT_WORKER_SECRET", AGENT_SECRET);
  await linkPhone(w.t, w.alice, "+15555550100");
  await w.t.run(async (ctx) => {
    const row = (await ctx.db.query("workspaceMembers").collect()).find((member) => member.userId === w.alice && member.workspaceId === w.shared);
    await ctx.db.patch(row!._id, { role: "editor" });
  });
  await w.access.reach.put([{ workspaceId: String(w.shared), slug: "object-push", kind: "shared", role: "editor", groups: [], at: 2 }]);
  const post = async (path: string, body: Record<string, unknown>) => {
    const response = await gatewayPost(w.t, path, body);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const session = async (token: string) => (await w.sessionOf(token)) as unknown as Full | null;
  /** Whatever ends are queued, tried now. */
  const settle = async () => {
    for (const job of await w.t.run((ctx) => ctx.db.query("accessTakeAways").collect())) await w.t.action(internal.functions.accessTakeAway.run, { id: job._id, attempt: job.attempt });
  };
  const named = (token: string) => token.startsWith(`cat1.${w.personal}.`);
  return { ...w, post, session, settle, named };
}
type World = Awaited<ReturnType<typeof world>>;

async function aBot(w: World) {
  await registerClient(w.t, "mcp_made_up");
  const grantId = await seedConnectedClient(w.t, { workspaceId: w.shared, userId: w.alice, clientId: "mcp_made_up", accessToken: BOT, scopes: ["context:read", "context:write"] });
  await w.access.connections.put([await w.t.query(internal.functions.accessConnections.connectionOf, { grantId: grantId as unknown as Id<"oauthGrants"> })]);
  return String(grantId);
}
const ticketOf = async (w: World, over: Record<string, unknown> = {}) => String((await w.post("/gateway/bots/helper/start", { accessToken: BOT, expectedWorkspaceId: w.shared, ...HELPER, ...over })).body.ticket);

/** The shared workspace's owner asks the assistant position Tex holds for Alice. */
async function wake(w: World) {
  // The note stands in the workspace's own object, which says that nobody outside is named on it.
  wholeObject(w, w.shared);
  const { rows } = w.stores.get(`workspace:${w.shared}`)!;
  rows.setHome("object");
  rows.put([{ id: "row-a", noteId: "note-a", path: "inbox/mail/a.md", kind: "file", at: 1 }]);
  await agentPost(w.t, "/agent-texts/app-session", { userId: w.alice });
  const writer = await w.t.run(async (ctx) => (await ctx.db.query("workspaceMembers").collect()).find((member) => member.workspaceId === w.shared && member.role === "owner")!.userId);
  const woke = await w.post("/gateway/mail/tex", { workspaceId: w.shared, path: "inbox/mail/a.md", seatOwner: w.alice, since: Date.parse("2026-12-24T20:06:00.000Z"), asks: [{ at: "2026-12-24T20:06:00.000Z", from: "made-up", writer }] });
  expect(woke.body.owner).toBe(w.personal);
  return woke;
}

async function aComputer(w: World) {
  const parentToken = String((await agentPost(w.t, "/agent-texts/app-session", { userId: w.alice })).body.accessToken);
  const machineId = await w.t.run((ctx) => ctx.db.insert("texMachines", { workspaceId: w.personal, ownerId: w.alice, name: "a-laptop", os: "macos", publicKey: "A".repeat(43), hashedGrant: "0".repeat(64), status: "active", createdAt: Date.now() }));
  const start = async (runId = RUN_ID) => await w.post("/gateway/machines/run-grant", { parentToken, machineId, runId, expiresAt: Date.now() + 600_000 });
  return { machineId, start };
}

test("a bot's helper is its person's object's: it acts as its bot, and ends with it, or when asked", async () => {
  const w = await world();
  const grantId = await aBot(w);
  const token = String((await w.post("/gateway/bots/helper/claim", { ticket: await ticketOf(w) })).body.accessToken);
  expect(w.named(token)).toBe(true);
  expect(await w.session(token)).toMatchObject({ grantId, clientId: "mcp_made_up", clientName: "Claude via Made Up", defaultWorkspaceId: w.shared, helper: { helperId: HELPER.helperId } });
  const [row] = await w.t.run((ctx) => ctx.db.query("botHelpers").collect());
  expect(row!.hashedAccessToken).toBe(await hashToken(token));
  expect((await w.post("/gateway/bots/helper/end", { accessToken: token, helperId: HELPER.helperId })).body).toMatchObject({ ended: true });
  await w.settle();
  expect(await w.session(token)).toBeNull();

  const second = String((await w.post("/gateway/bots/helper/claim", { ticket: await ticketOf(w, { helperId: "hlp_1111111111111111" }) })).body.accessToken);
  expect(await w.session(second)).not.toBeNull();
  await w.access.connections.revoke(grantId, Date.now());
  expect(await w.session(second)).toBeNull();
});

test("a part of a job on a computer acts as the person's texts, and ends with the part, or with the computer", async () => {
  const w = await world();
  const { machineId, start } = await aComputer(w);
  const token = String((await start()).body.accessToken);
  expect(w.named(token)).toBe(true);
  const session = await w.session(token);
  expect(session).toMatchObject({ clientId: "context_tex_machine_run", clientName: "Tex on your computer", defaultWorkspaceId: w.personal });
  expect(session!.workspaces.map((place) => place.workspaceId).sort()).toEqual([w.personal, w.shared].map(String).sort());
  expect((await w.post("/gateway/machines/run-grant/revoke", { runId: RUN_ID })).body).toEqual({ revoked: 1 });
  await w.settle();
  expect(await w.session(token)).toBeNull();

  const second = String((await start(`run_${"b".repeat(24)}`)).body.accessToken);
  expect(await w.session(second)).not.toBeNull();
  expect((await w.post("/gateway/machines/revoke", { machineId, userId: w.alice })).status).toBe(200);
  await w.settle();
  expect(await w.session(second)).toBeNull();
});

test("an end its object misses is tried until it has it", async () => {
  const w = await world();
  const { start } = await aComputer(w);
  const token = String((await start()).body.accessToken);
  w.fail([REVOKE]);
  await w.post("/gateway/machines/run-grant/revoke", { runId: RUN_ID });
  const [job] = await w.t.run((ctx) => ctx.db.query("accessTakeAways").collect());
  expect(job).toMatchObject({ kind: "bound", workspaceId: w.personal, tokenHashes: [await hashToken(token)] });
  await w.t.run((ctx) => ctx.db.patch(job!._id, { attempt: 5 }));
  expect(await w.session(token)).not.toBeNull();
  w.fail([]);
  await w.settle();
  expect(await w.session(token)).toBeNull();
  expect(await w.t.run((ctx) => ctx.db.query("accessTakeAways").collect())).toEqual([]);
});

test("a seat run reaches the one workspace its ask is in, below owner", async () => {
  const w = await world();
  const woke = await wake(w);
  const due = async () => (await agentPost(w.t, "/agent-texts/mail-runs/due", { owner: w.personal })).body.runs as { accessToken: string; kept?: unknown }[];
  const [run] = await due();
  expect(Object.keys(run!).sort()).toEqual(["accessToken", "mailboxId", "path", "runId", "workspaceId"]);
  expect(w.named(run!.accessToken)).toBe(true);
  const session = await w.session(run!.accessToken);
  expect(session!.workspaces).toEqual([{ workspaceId: w.shared, slug: "object-push", role: "editor", kind: "shared" }]);
  expect([...session!.scopes].sort()).toEqual(["context:read", "context:write"]);
  expect(session!.seatRun).toMatchObject({ workspaceId: w.shared, path: "inbox/mail/a.md", mailboxId: woke.body.mailboxId });
});

test("no bounded token is handed out that its object did not keep, and none leaves a row", async () => {
  const w = await world();
  await aBot(w);
  const { start } = await aComputer(w);
  const ticket = await ticketOf(w);
  await wake(w);
  w.fail([KEEP]);
  expect(await start()).toEqual({ status: 503, body: { error: "connection_not_kept" } });
  expect((await w.post("/gateway/bots/helper/claim", { ticket })).body).toEqual({ error: expect.stringMatching(/Ask start_helper for a new one/) });
  const due = async () => await agentPost(w.t, "/agent-texts/mail-runs/due", { owner: w.personal });
  expect(await due()).toEqual({ status: 503, body: { error: "connection_not_kept" } });
  expect(await w.t.run(async (ctx) => [...(await ctx.db.query("texMachineRunGrants").collect()), ...(await ctx.db.query("botHelpers").collect())])).toEqual([]);
  // The mail run is waiting still, not lost.
  w.fail([]);
  const [run] = (await due()).body.runs as { accessToken: string }[];
  expect(await w.session(run!.accessToken)).toMatchObject({ defaultWorkspaceId: w.shared });
});

test.each(["its workspace", "its owner's account"])("a run ends when its computer goes with %s", async (way) => {
  const w = await world();
  const { machineId, start } = await aComputer(w);
  const owner = await w.t.run(async (ctx) => (await ctx.db.query("workspaceMembers").collect()).find((member) => member.workspaceId === w.shared && member.role === "owner")!.userId);
  await w.t.run((ctx) => ctx.db.patch(machineId, { workspaceId: w.shared, ownerId: owner }));
  const token = String((await start()).body.accessToken);
  expect(await w.session(token)).not.toBeNull();
  await w.t.run(async (ctx) => await (way === "its workspace" ? finalizeWorkspaceDeletion(ctx as never, w.shared) : deletePersonalRows(ctx as never, owner)));
  await w.settle();
  expect(await w.session(token)).toBeNull();
});

test("a helper asked for an odd length of time still starts", async () => {
  const w = await world();
  await aBot(w);
  const token = String((await w.post("/gateway/bots/helper/claim", { ticket: await ticketOf(w, { hours: 1 / 3 + 1e-9 }) })).body.accessToken);
  expect(await w.session(token)).not.toBeNull();
});

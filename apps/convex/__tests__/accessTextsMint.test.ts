/**
 * The session of a person's own Tex where no text came in: the app's chat, a job's next part, a run answering their mail.
 * Minted through the texting Worker's routes and opened by the person's own object behind the gateway's real door
 * (`functions/lib/accessHandOff/textsMint.ts`). Every value is fake.
 *
 * Sabotage, each confirmed to fail here: a `cat_` token for a switched person; no push after a miss; a token handed out
 * that no object opened; the mail run claimed before its session is open; Convex not asked last; a pause pushed only where
 * `texting` is `object`; a failed push not tried again.
 */
import { sessionSaid } from "./tokenSession.helpers";
import { afterEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import { lockOutPhone } from "../functions/signInAlerts";
import { TEXTS_CLIENT_ID } from "../functions/textLinks";
import { consoleWorld } from "./consoleWorld.helpers";
import { addMember, createUser, createWorkspace, } from "./fixtures.helpers";
import { AGENT_SECRET, agentPost, linkPhone } from "./routines.helpers";

const OPEN = "person.texting.openFor";
const PUT = "person.texting.put";
const PHONE = "+15555550100";

vi.setConfig({ testTimeout: 60_000 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function world() {
  const w = await consoleWorld();
  vi.stubEnv("AGENT_WORKER_SECRET", AGENT_SECRET);
  await linkPhone(w.t, w.alice, PHONE);
  const convexSays = async (accessToken: string) => ((await (await sessionSaid(w.t, { accessToken })).json()) as { session: Record<string, unknown> | null }).session;
  const app = async () => await agentPost(w.t, "/agent-texts/app-session", { userId: w.alice });
  const phone = async () => await agentPost(w.t, "/agent-texts/session", { phone: PHONE });
  return { ...w, convexSays, app, phone };
}

test.each(["app", "phone"] as const)("the %s session is opened by the person's object, and reaches what Convex's copy does", async (way) => {
  const w = await world();
  const { status, body } = await w[way]();
  expect(status).toBe(200);
  expect(body).toMatchObject({ status: "linked", timeZone: expect.any(String) });
  for (const field of ["userId", "personal", "texting", "settings"]) expect(body).not.toHaveProperty(field);
  const token = String(body.accessToken);
  expect(token.startsWith(`cat1.${w.personal}.`)).toBe(true);
  const session = (await w.sessionOf(token)) as unknown as { clientId: string; actorUserId: string; scopes: string[]; defaultWorkspaceId: string; workspaces: { workspaceId: string }[] };
  const said = (await w.convexSays(token)) as unknown as typeof session;
  expect(session).toMatchObject({ clientId: TEXTS_CLIENT_ID, actorUserId: w.alice, defaultWorkspaceId: w.personal });
  expect([...session.scopes].sort()).toEqual([...said.scopes].sort());
  expect(session.workspaces.map((row) => row.workspaceId).sort()).toEqual(said.workspaces.map((row) => row.workspaceId).sort());
  // The record was missing, so it was sent once; the next turn needs only the open.
  const sent = w.ops().filter((op: string) => op === PUT).length;
  expect(sent).toBe(1);
  const next = String((await w[way]()).body.accessToken);
  expect(w.ops().filter((op: string) => op === PUT)).toHaveLength(sent);
  // A turn still running keeps its own.
  expect(await w.sessionOf(token)).not.toBeNull();
  expect(await w.sessionOf(next)).not.toBeNull();
});

test("no token is handed out that the object did not open", async () => {
  const w = await world();
  w.fail([OPEN]);
  expect(await w.app()).toEqual({ status: 503, body: { error: "connection_not_kept" } });
  w.fail([]);
  expect((await w.app()).status).toBe(200);
});

const pushes = async (w: Awaited<ReturnType<typeof world>>) =>
  (await w.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).filter((job) => job.name.includes("textingObjects") && job.state.kind === "pending").map((job) => job.args[0] as { attempt?: number });

test("ATTACK: a pause ends a session at once, though no text of theirs was ever answered by the object, and is tried until it lands", async () => {
  const w = await world();
  const token = String((await w.app()).body.accessToken);
  expect(await w.sessionOf(token)).not.toBeNull();
  w.fail([PUT]);
  await w.t.run(async (ctx) => await lockOutPhone(ctx as never, w.alice));
  const push = async (attempt: number) => await w.t.action(internal.functions.textingObjects.push, { workspaceId: w.personal, attempt });
  // The pause's own push is tried by the scheduler itself: it fails here, and leaves the next try waiting.
  await vi.waitFor(async () => expect((await pushes(w)).map((job) => job.attempt)).toEqual([1]));
  expect(await w.sessionOf(token)).not.toBeNull();
  w.fail([]);
  expect(await push(1)).toBe("pushed");
  expect(await w.sessionOf(token)).toBeNull();
  expect((await w.app()).body).toEqual({ status: "unlinked" });
});

test.each(["unlinked", "linked to somebody else"])("ATTACK: a phone %s while its session opens gets no token", async (how) => {
  const w = await world();
  await w.phone();
  const bo = await createUser(w.t, "bo@example.invalid");
  await createWorkspace(w.t, bo, "bo-made-up", { kind: "personal" });
  let moved = 0;
  const through = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const answer = await through(url, init);
    if (new Headers(init.headers).get("x-tex-call")?.includes(OPEN)) await w.t.run(async (ctx) => {
      for (const link of await ctx.db.query("phoneLinks").collect()) await (how === "unlinked" ? ctx.db.delete(link._id) : ctx.db.patch(link._id, { userId: bo }));
      moved += 1;
    });
    return answer;
  });
  expect((await w.phone()).body).toEqual({ status: "unlinked" });
  expect(moved).toBe(1);
});

test("ATTACK: a phone the object was never told of opens nothing, so unlinking it always has a session to end", async () => {
  const w = await world();
  await w.app();
  await linkPhone(w.t, w.alice, "+15555550111");
  w.fail([PUT]);
  expect((await agentPost(w.t, "/agent-texts/session", { phone: "+15555550111" })).status).toBe(503);
  w.fail([]);
  expect((await agentPost(w.t, "/agent-texts/session", { phone: "+15555550111" })).status).toBe(200);
});

test("a person whose object decides nothing yet is given no token, and one once it does", async () => {
  const w = await world();
  const bo = await createUser(w.t, "bo@example.invalid");
  const home = await createWorkspace(w.t, bo, "bo-made-up", { kind: "personal" });
  await addMember(w.t, w.shared, bo, "editor");
  const app = async () => await agentPost(w.t, "/agent-texts/app-session", { userId: bo });
  expect(await app()).toEqual({ status: 503, body: { error: "connection_not_kept" } });
  // The run their workspace started puts them there by itself.
  const token = await vi.waitFor(async () => {
    const { status, body } = await app();
    expect(status).toBe(200);
    return String(body.accessToken);
  }, { timeout: 10_000, interval: 50 });
  expect(token.startsWith(`cat1.${home}.`)).toBe(true);
  expect(await w.convexSays(token)).toMatchObject({ actorUserId: bo });
});

test("a run answering their mail is claimed only once its session is open, and every run shares it", async () => {
  const w = await world();
  await w.t.run(async (ctx) => {
    for (const path of ["a.md", "b.md"]) await ctx.db.insert("texMailRuns", { ownerWorkspaceId: w.personal, userId: w.alice, workspaceId: w.personal, path, mailboxId: "mb_made_up", status: "due", createdAt: Date.now() } as never);
  });
  const claim = async () => await agentPost(w.t, "/agent-texts/mail-runs/due", { owner: w.personal });
  w.fail([OPEN]);
  expect((await claim()).status).toBe(503);
  w.fail([]);
  const runs = (await claim()).body.runs as { path: string; accessToken: string }[];
  expect(runs.map((run) => run.path).sort()).toEqual(["a.md", "b.md"]);
  expect(new Set(runs.map((run) => run.accessToken)).size).toBe(1);
  expect(await w.sessionOf(runs[0]!.accessToken)).toMatchObject({ actorUserId: w.alice });
  expect((await claim()).body.runs).toEqual([]);
  expect(await w.t.query(internal.functions.textingObjects.recordFor, { workspaceId: w.personal })).toMatchObject({ paused: false });
});

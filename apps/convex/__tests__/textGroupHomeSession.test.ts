import { afterEach, describe, expect, test, vi } from "vitest";
import { sessionSaid } from "./tokenSession.helpers";
import { api } from "../_generated/api";
import { addMember, asUser, createUser, createWorkspace, } from "./fixtures.helpers";
import { migrate, pinnedWorld, type PinnedWorld } from "./pinnedReaders.helpers";

/**
 * A GROUP CHAT'S OWN SHORT SIGN-IN READS ITS HOME AND NOTHING ELSE (`functions/lib/textGroupHomeSession.ts`; Dev2,
 * 2026-11-28): the judge in Tex's Worker reads each group message's chat ledger on a sign-in, never on the chat's key
 * alone. Fake values only.
 *
 * ## Sabotage record (run by hand; each must fail a test here)
 *
 *   the grant minted with the chat's reach instead of `[]`        -> "reads the home and nothing else" fails
 *   `homeBinder` dropped from `openHomeSession`                     -> "a muted chat has none" fails
 *   the reuse lookup ignoring `reachFor`                           -> "leaves a turn's own grant as it was" fails
 */

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const ADA = "+15555550100";
const BO = "+15555550111";
const GUEST = "+15555550133";

type T = PinnedWorld["t"];

async function agentPost(t: T, path: string, body: unknown, secret = AGENT_SECRET) {
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: (text.startsWith("{") ? JSON.parse(text) : {}) as Record<string, unknown> };
}

async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await agentPost(t, "/agent-texts/link", { phone, code })).body.status).toBe("linked");
  return userId;
}

const turn = async (t: T, sender: string, extra: Record<string, unknown> = {}, participants = [ADA, BO, GUEST, LINE]) =>
  (await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender, participants, mint: true, ...extra })).body;
const homeSession = async (t: T, groupId = GROUP) => await agentPost(t, "/agent-texts/group/home-session", { line: LINE, groupId });

type Session = { workspaces: { workspaceId: string; slug?: string; chatHome?: string }[] };
async function resolves(t: T, accessToken: string): Promise<Session | null> {
  const response = await sessionSaid(t, { accessToken });
  return ((await response.json()) as { session: Session | null }).session;
}

/** Ada and Bo, each with an account and a shared workspace of theirs, and a guest: a chat answered from its home. */
async function world() {
  const w = await pinnedWorld();
  await migrate(w);
  const ada = await texter(w.t, "ada", ADA);
  const bo = await texter(w.t, "bo", BO);
  const studio = await createWorkspace(w.t, bo, "studio", { kind: "shared" });
  await addMember(w.t, studio, ada, "member");
  return { ...w, ada, bo, studio };
}

const homeGrants = async (t: T) =>
  await t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).filter((grant) => grant.texGroup?.reachFor === "home"));

describe("a group chat's home sign-in", () => {
  test("is minted for a chat with a home, on its sponsor, and reads the home and nothing else", async () => {
    const w = await world();
    // Ada and Bo alone: the chat's own reach is the workspace they share, which a turn's grant reads and this one never does.
    expect((await turn(w.t, ADA, { routine: true }, [ADA, BO, LINE])).reach).toEqual(["studio"]);
    const opened = await homeSession(w.t);
    expect(opened.status).toBe(200);
    expect(opened.body).toMatchObject({ status: "ready", accessToken: expect.stringMatching(/^cat1\./), expiresAt: expect.any(Number) });
    const session = await resolves(w.t, opened.body.accessToken as string);
    expect(session?.workspaces).toHaveLength(1);
    expect(session!.workspaces[0]).toMatchObject({ slug: "context-lc", chatHome: expect.stringMatching(/^tex\/groups\//) });
    expect(session!.workspaces.map((row) => row.workspaceId)).not.toContain(String(w.studio));
    const chat = await w.t.run(async (ctx) => (await ctx.db.query("textGroups").collect())[0]);
    // The chat's own ledger is the one its store opens (`apps/mcp/src/sessionStore.js` `texChatsOf`), and no other.
    expect((session as unknown as { texChatId?: string }).texChatId).toBe(chat!.groupKey);
    const [grant] = await homeGrants(w.t);
    expect(grant).toMatchObject({ userId: chat!.sponsorId, workspaceId: w.pinned, texGroup: { homeOnly: true, reachFor: "home", reach: [] } });
  });

  test("is none for a chat nobody has set up, and is refused without the Worker's secret", async () => {
    const w = await world();
    expect((await homeSession(w.t)).body).toEqual({ status: "none" });
    expect((await homeSession(w.t, "00000000-0000-4000-8000-000000000000")).body).toEqual({ status: "none" });
    await turn(w.t, ADA);
    const refused = await agentPost(w.t, "/agent-texts/group/home-session", { line: LINE, groupId: GROUP }, "not-the-secret");
    expect(refused.status).toBe(401);
    expect(await homeGrants(w.t)).toEqual([]);
  });

  test("a muted chat has none, and a sign-in minted before the mute ends with it", async () => {
    const w = await world();
    await turn(w.t, ADA);
    const before = (await homeSession(w.t)).body;
    await turn(w.t, ADA, { mint: false, command: { kind: "stop" } });
    expect((await homeSession(w.t)).body).toEqual({ status: "none" });
    expect(await resolves(w.t, before.accessToken as string)).toBeNull();
  });

  test("keeps one grant per chat: a new sign-in replaces the last, which still answers until it runs out", async () => {
    const w = await world();
    await turn(w.t, ADA);
    const first = (await homeSession(w.t)).body;
    const second = (await homeSession(w.t)).body;
    expect(second.accessToken).not.toBe(first.accessToken);
    expect(await homeGrants(w.t)).toHaveLength(1);
    expect(await resolves(w.t, first.accessToken as string)).not.toBeNull();
    expect(await resolves(w.t, second.accessToken as string)).not.toBeNull();
  });

  test("leaves a turn's own grant as it was", async () => {
    const w = await world();
    const routine = await turn(w.t, ADA, { routine: true });
    const before = await resolves(w.t, routine.accessToken as string);
    await homeSession(w.t);
    expect(await resolves(w.t, routine.accessToken as string)).toEqual(before);
    const turnGrants = await w.t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).filter((grant) => grant.texGroup !== undefined && grant.texGroup.reachFor !== "home"));
    expect(turnGrants.every((grant) => grant.texGroup?.reachFor !== "home")).toBe(true);
    expect(turnGrants.length).toBeGreaterThan(0);
  });
});

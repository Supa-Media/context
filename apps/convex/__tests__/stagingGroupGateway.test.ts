import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { asUser, createUser, createWorkspace, gatewayPost } from "./fixtures.helpers";
import { migrate, pinnedWorld, type PinnedWorld } from "./pinnedReaders.helpers";
import { stagingChatRowHolds } from "../functions/textGroupsStaging";

/**
 * THE CONTROL PLANE'S WORD THAT A GROUP CHAT IS STAGING-ONLY (Sayo via Billy, 2026-12-06, six conditions;
 * `functions/textGroupsStaging.ts` `stagingChatHolds`, `lib/gatewayRoutes/sessions.ts`). `GatewayStaging` admits a group
 * grant only on this word (`apps/mcp/src/http/stagingGroup.js`). Fake values only.
 *
 * ## Sabotage record (2026-12-07; each applied, the named test seen failing, reverted)
 *
 *   `stagingChatRowHolds` not reading `staging`        -> "a row holds only when marked staging…" and "…the word follows the row" fail
 *   `stagingChatRowHolds` not reading `reachGuests`    -> the same two fail
 *   `/gateway/session` not sending `texStagingChat`    -> "the simulator's group grant carries the word…" fails
 *
 * A real person joining a staging-marked chat: the turn that first sees them rewrites `reachPeople` and `reachGuests`
 * (`lib/textGroupHomeOnly.ts`) in the same mutation that mints its grant, before the token exists, and every request's
 * `/gateway/session` reads the row live ("the word follows the row"), so no turn runs on the staging door with them.
 */

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const STAGING_SECRET = "test-staging-agent-secret-not-a-real-one";
const TEST_ACCOUNT = "persona@example.invalid";
const PERSONA_PHONE = "+12025550111";
const FICTIONAL = "+12025550122";
const SIM_LINE = "+15555550100";
const SIM_GROUP = `sim-group-${"b".repeat(32)}`;

type T = PinnedWorld["t"];

async function agentPost(t: T, path: string, body: unknown, secret: string) {
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: (text.startsWith("{") ? JSON.parse(text) : {}) as Record<string, unknown> };
}

type Session = { texLivePersona?: boolean; texStagingChat?: { workspaceId: string; chatHome: string }; texChatId?: string; workspaces: { workspaceId: string; homeOnly?: boolean; chatHome?: string }[] };
async function resolves(t: T, accessToken: string): Promise<Session | null> {
  return ((await (await gatewayPost(t, "/gateway/session", { accessToken })).json()) as { session: Session | null }).session;
}

/** The staging test account with a linked fictional phone, on a deployment with a pinned workspace. */
async function world() {
  const w = await pinnedWorld();
  await migrate(w);
  vi.stubEnv("AGENT_WORKER_SECRET", AGENT_SECRET);
  vi.stubEnv("STAGING_AGENT_WORKER_SECRET", STAGING_SECRET);
  vi.stubEnv("TEX_LIVE_EMAIL", TEST_ACCOUNT);
  const persona = await createUser(w.t, TEST_ACCOUNT);
  const personaWs = await createWorkspace(w.t, persona, "persona", { kind: "personal" });
  const { code } = await asUser(w.t, persona).action(api.functions.textLinks.startPhoneLink, { phone: PERSONA_PHONE });
  expect((await agentPost(w.t, "/agent-texts/link", { phone: PERSONA_PHONE, code }, AGENT_SECRET)).body.status).toBe("linked");
  vi.stubEnv("TEX_STAGING_PERSONA", `${persona} ${personaWs}`);
  return { ...w, persona, personaWs };
}

const simTurn = async (t: T) =>
  (await agentPost(t, "/agent-texts/group", { line: SIM_LINE, groupId: SIM_GROUP, sender: PERSONA_PHONE, participants: [PERSONA_PHONE, FICTIONAL], mint: true }, STAGING_SECRET)).body;

describe("the staging-only chat word", () => {
  test("a row holds only when marked staging, its people the test account, its numbers fictional", () => {
    const user = "user_persona";
    const ok = { staging: true as const, reachPeople: [user as never], reachGuests: [FICTIONAL], sponsorId: user as never };
    expect(stagingChatRowHolds(ok, user)).toBe(true);
    expect(stagingChatRowHolds({ ...ok, reachPeople: undefined, reachGuests: undefined, sponsorId: undefined }, user)).toBe(true);
    expect(stagingChatRowHolds(null, user)).toBe(false);
    expect(stagingChatRowHolds({ ...ok, staging: undefined }, user)).toBe(false);
    expect(stagingChatRowHolds({ ...ok, sponsorId: "user_other" as never }, user)).toBe(false);
    expect(stagingChatRowHolds({ ...ok, reachPeople: [user as never, "user_other" as never] }, user)).toBe(false);
    for (const phone of ["+12025551234", "+12025550200", "+447700900123", "", "+1 202 555 0122"]) expect(stagingChatRowHolds({ ...ok, reachGuests: [FICTIONAL, phone] }, user)).toBe(false);
  });

  test("the simulator's group grant carries the word, and reaches only the chat's home and the persona's own workspace", async () => {
    const w = await world();
    const answer = await simTurn(w.t);
    expect(answer.status).toBe("ready");
    const session = await resolves(w.t, answer.accessToken as string);
    expect(session?.texLivePersona).toBe(true);
    // The word is the chat's own home, the one row of the grant that is a home.
    const homes = (session?.workspaces ?? []).filter((row) => row.homeOnly === true);
    expect(homes).toHaveLength(1);
    expect(session?.texStagingChat).toEqual({ workspaceId: homes[0].workspaceId, chatHome: homes[0].chatHome });
    expect(session?.texStagingChat?.chatHome).toMatch(/^tex\/groups\//);
    for (const row of session?.workspaces ?? []) expect(row.homeOnly === true || row.workspaceId === w.personaWs).toBe(true);
  });

  test("a real group's grant gets no word, though the test account is in it", async () => {
    const w = await world();
    // The production door, a real-format group id and a real-format number beside the persona.
    const answer = (await agentPost(w.t, "/agent-texts/group", { line: "+15555550001", groupId: "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E70", sender: PERSONA_PHONE, participants: [PERSONA_PHONE, "+12025551234", "+15555550001"], mint: true }, AGENT_SECRET)).body;
    expect(answer.status).toBe("ready");
    const session = await resolves(w.t, answer.accessToken as string);
    expect(session?.texLivePersona).toBe(true);
    expect(session?.texStagingChat).toBeUndefined();
  });

  test("a row with a real number, another account, or no staging mark is not staging-only; the word follows the row", async () => {
    const w = await world();
    const answer = await simTurn(w.t);
    const token = answer.accessToken as string;
    const row = async () => await w.t.run(async (ctx) => (await ctx.db.query("textGroups").collect()).find((r) => r.staging === true || r.reachGuests !== undefined)!);
    const chat = await row();
    expect((await resolves(w.t, token))?.texStagingChat).toBeDefined();
    await w.t.run(async (ctx) => void (await ctx.db.patch(chat._id, { reachGuests: [FICTIONAL, "+12025551234"] })));
    expect((await resolves(w.t, token))?.texStagingChat).toBeUndefined();
    await w.t.run(async (ctx) => void (await ctx.db.patch(chat._id, { reachGuests: [FICTIONAL], reachPeople: [w.persona, w.staff] })));
    expect((await resolves(w.t, token))?.texStagingChat).toBeUndefined();
    await w.t.run(async (ctx) => void (await ctx.db.patch(chat._id, { reachPeople: [w.persona], staging: undefined })));
    expect((await resolves(w.t, token))?.texStagingChat).toBeUndefined();
  });

  test("nobody's group grant carries the word while the persona is not the test account", async () => {
    const w = await world();
    const token = (await simTurn(w.t)).accessToken as string;
    vi.stubEnv("TEX_LIVE_EMAIL", "someone-else@example.invalid");
    const session = await resolves(w.t, token);
    expect(session?.texStagingChat).toBeUndefined();
  });
});

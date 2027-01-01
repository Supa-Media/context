/**
 * A Lab test chat in one of a developer's own group chats (`/agent-texts/lab-group-session`,
 * `lib/textGroupLabSession.ts`; plan `@supa/projects/tex-test-chats/plan.md` step 5, Steve Jobs 2026-12-06: send as
 * yourself, never as another member). Pinned: only a developer, only in a chat they are in, gets a grant; it reads the
 * chat's home as a real turn of theirs would and nothing wider; it never touches a real turn's grant, nor a real turn
 * it; and nothing of the chat row changes.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record (temporary local edits, reverted, 2026-12-06)
 *
 *   `labGroupSession` skipping the `homeUsers` check           -> "a developer not in the chat is refused" fails
 *   `developer` answering any live caller                       -> "a member of the chat who is not a developer" fails
 *   `mintHomeOnlyGrant` without its `lab !== true` filter        -> "never touches a real turn's grant" fails
 *
 * "reads only the chat's reach" holds twice: the grant carries the chat's reach, and the gateway re-checks every row for
 * each of `reachPeople` per request, so a wider snapshot would still be cut back there.
 */

import { sessionSaid } from "./tokenSession.helpers";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { addMember, asUser, createUser, createWorkspace } from "./fixtures.helpers";
import { chatRow } from "../functions/lib/accessHandOff/chatRows";
import { hashToken } from "../functions/lib/crypto";
import { migrate, pinnedWorld, type PinnedWorld } from "./pinnedReaders.helpers";
import { registerClient, seedConnectedClient, token } from "./controlPlane/fixtures.helpers";

vi.setConfig({ testTimeout: 60_000 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const NORA = "+15555550100";
const WREN = "+15555550111";
const JUNO = "+15555550122";
const NORA_AI = token("nora_ai_client");
const WREN_AI = token("wren_ai_client");
const JUNO_AI = token("juno_ai_client");
const CLIENT = "mcp_client_lab_group";

type T = PinnedWorld["t"];

async function agentPost(t: T, path: string, body: unknown, secret = AGENT_SECRET) {
  const response = await t.fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  return { status: response.status, body: response.status === 200 ? (JSON.parse(await response.text()) as Record<string, unknown>) : null };
}

async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  const own = await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  expect((await agentPost(t, "/agent-texts/link", { phone, code })).body?.status).toBe("linked");
  return { userId, own };
}

type Session = { defaultWorkspaceId: string; workspaces: Array<{ workspaceId: string; slug?: string }> };
async function resolves(t: T, accessToken: string): Promise<Session | null> {
  const response = await sessionSaid(t, { accessToken });
  return ((await response.json()) as { session: Session | null }).session;
}

/**
 * Nora and Wren text Tex in one group; Nora and Juno are staff editors of the pinned context (developers), Wren is not.
 * Juno is not in the chat. Nora also has a shared workspace of her own the chat doesn't share.
 */
async function world() {
  const w = await pinnedWorld();
  vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid,nora@example.invalid,juno@example.invalid");
  await migrate(w);
  const nora = await texter(w.t, "nora", NORA);
  const wren = await texter(w.t, "wren", WREN);
  const juno = await texter(w.t, "juno", JUNO);
  for (const person of [nora, juno]) await addMember(w.t, w.pinned, person.userId, "editor", w.staff);
  const private_ = await createWorkspace(w.t, nora.userId, "nora-studio", { kind: "shared" });
  await registerClient(w.t, CLIENT);
  for (const [person, accessToken] of [[nora, NORA_AI], [wren, WREN_AI], [juno, JUNO_AI]] as const) await seedConnectedClient(w.t, { workspaceId: person.own, userId: person.userId, clientId: CLIENT, accessToken });
  // A real turn makes the chat, its home, its people and its sponsor.
  const real = await agentPost(w.t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender: NORA, participants: [NORA, WREN, LINE], mint: true });
  expect(real.body).toMatchObject({ status: "ready", minted: true });
  const chat = await w.t.run(async (ctx) => (await ctx.db.query("textGroups").collect())[0]!);
  return { ...w, nora, wren, juno, private_, chat, realToken: real.body!.accessToken as string };
}

const lab = (t: T, accessToken: string, chat: string, secret?: string) => agentPost(t, "/agent-texts/lab-group-session", { accessToken, chat }, secret);
const grants = (t: T) => t.run(async (ctx) => (await ctx.db.query("oauthGrants").collect()).filter((g) => g.texGroup !== undefined));

describe("a Lab test chat in a developer's own group chat", () => {
  test("a developer in the chat gets a grant that reads the chat's home, named as themselves, and nothing of the chat changes", async () => {
    const w = await world();
    const before = w.chat;
    const { body } = await lab(w.t, NORA_AI, w.chat.groupKey);
    expect(body).toMatchObject({ status: "ok", slug: "context-lc", handle: "nora", accessToken: expect.stringMatching(/^cat1\./) });
    expect((body!.people as Array<{ handle: string }>).map((p) => p.handle).sort()).toEqual(["nora", "wren"]);
    expect(JSON.stringify(body)).not.toContain(WREN);
    const session = await resolves(w.t, body!.accessToken as string);
    expect(session).not.toBeNull();
    expect(session!.workspaces.map((row) => row.workspaceId)).toContain(w.pinned);
    const after = await w.t.run(async (ctx) => await ctx.db.get(before._id));
    expect(after).toEqual(before);
    const kept = (await grants(w.t)).find((g) => g.texGroup?.lab === true)!;
    expect(kept).toMatchObject({ userId: w.nora.userId, texGroup: { homeOnly: true, reachFor: "asker", taggerId: w.nora.userId, lab: true } });
  });

  test("it reads only the chat's reach, never the developer's own wider one", async () => {
    const w = await world();
    const { body } = await lab(w.t, NORA_AI, w.chat.groupKey);
    const session = await resolves(w.t, body!.accessToken as string);
    const ids = session!.workspaces.map((row) => row.workspaceId);
    expect(ids).not.toContain(w.private_);
    expect(ids).not.toContain(w.nora.own);
  });

  test("a developer not in the chat is refused, as is a chat that doesn't exist, with the same answer", async () => {
    const w = await world();
    expect((await lab(w.t, JUNO_AI, w.chat.groupKey)).body).toEqual({ status: "refused" });
    expect((await lab(w.t, NORA_AI, "f".repeat(64))).body).toEqual({ status: "refused" });
    expect((await grants(w.t)).some((g) => g.texGroup?.lab === true)).toBe(false);
  });

  test("a member of the chat who is not a developer is refused, and so is a dead token", async () => {
    const w = await world();
    expect((await lab(w.t, WREN_AI, w.chat.groupKey)).body).toEqual({ status: "refused" });
    expect((await lab(w.t, "cat_not_a_real_token_0000000000", w.chat.groupKey)).body).toEqual({ status: "refused" });
    // The real turn's own group token is no developer's AI client either.
    expect((await lab(w.t, w.realToken, w.chat.groupKey)).body).toEqual({ status: "refused" });
  });

  test("only the agent Worker's secret opens it, and a body without a token or a chat key is a bad request", async () => {
    const w = await world();
    expect((await lab(w.t, NORA_AI, w.chat.groupKey, "not-the-secret")).status).toBe(401);
    expect((await agentPost(w.t, "/agent-texts/lab-group-session", { chat: w.chat.groupKey })).body).toEqual({ status: "bad_request" });
    expect((await lab(w.t, NORA_AI, "not-a-key")).body).toEqual({ status: "bad_request" });
  });

  test("it never touches a real turn's grant, and a real turn never touches it", async () => {
    const w = await world();
    const realBefore = (await grants(w.t)).filter((g) => g.texGroup?.lab !== true);
    await lab(w.t, NORA_AI, w.chat.groupKey);
    await lab(w.t, NORA_AI, w.chat.groupKey);
    const labGrants = (await grants(w.t)).filter((g) => g.texGroup?.lab === true);
    expect(labGrants).toHaveLength(1);
    expect((await grants(w.t)).filter((g) => g.texGroup?.lab !== true)).toEqual(realBefore);
    const labToken = labGrants[0]!.hashedAccessToken;
    // With Nora's own real grant gone, a real turn of hers must still mint its own, never take the Lab's.
    await w.t.run(async (ctx) => {
      for (const g of realBefore) if (g.userId === w.nora.userId) await ctx.db.patch(g._id, { status: "revoked" });
    });
    const real = await agentPost(w.t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender: NORA, participants: [NORA, WREN, LINE], mint: true });
    expect(real.body).toMatchObject({ status: "ready", minted: true });
    const after = (await grants(w.t)).filter((g) => g.texGroup?.lab === true);
    expect(after).toHaveLength(1);
    expect(after[0]!.hashedAccessToken).toBe(labToken);
  });
});

// The Lab word on a chat's connection (`accessHandOff/chatRows.ts`, `lib/stagingChat.ts` `labChatHomeFor`, Dev 2026-12-14): staging's Tex door admits a
// Lab group grant only with it. Sabotage (2026-12-14): `labChatHomeFor` not checking `texGroup.lab` fails "a real turn's
// grant carries no Lab word"; not checking the developer list fails "…nor does anyone's while no developer is named".
describe("the Lab word on a resolved session", () => {
  const wordOf = async (t: T, accessToken: string) => {
    const tokenHash = await hashToken(accessToken);
    const row = (await t.run(async (ctx) => await chatRow(ctx, tokenHash, Date.now() + 60_000))) as { chat: { labChat?: unknown } } | null;
    expect(row).not.toBeNull();
    return row!.chat.labChat;
  };

  test("a named developer's Lab grant carries the chat's home", async () => {
    const w = await world();
    vi.stubEnv("TEX_STAGING_DEVELOPERS", `${w.nora.userId} ${w.nora.own}`);
    const { body } = await lab(w.t, NORA_AI, w.chat.groupKey);
    const word = await wordOf(w.t, body!.accessToken as string);
    expect(word).toMatchObject({ workspaceId: w.pinned, chatHome: expect.stringMatching(/^tex\/groups\//) });
  });

  test("a real turn's grant carries no Lab word, nor does anyone's while no developer is named or the list is long", async () => {
    const w = await world();
    vi.stubEnv("TEX_STAGING_DEVELOPERS", `${w.nora.userId} ${w.nora.own}`);
    expect(await wordOf(w.t, w.realToken)).toBeUndefined();
    const { body } = await lab(w.t, NORA_AI, w.chat.groupKey);
    const labToken = body!.accessToken as string;
    vi.stubEnv("TEX_STAGING_DEVELOPERS", "");
    expect(await wordOf(w.t, labToken)).toBeUndefined();
    vi.stubEnv("TEX_STAGING_DEVELOPERS", `${w.juno.userId} ${w.juno.own}`);
    expect(await wordOf(w.t, labToken)).toBeUndefined();
    vi.stubEnv("TEX_STAGING_DEVELOPERS", `${w.nora.userId} ${w.nora.own}, ${w.juno.userId} ${w.juno.own}, ${w.wren.userId} ${w.wren.own}`);
    expect(await wordOf(w.t, labToken)).toBeUndefined();
  });
});

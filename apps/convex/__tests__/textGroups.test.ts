import { afterEach, describe, expect, test, vi } from "vitest";
import { sessionSaid } from "./tokenSession.helpers";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { addMember, asUser, createUser, createWorkspace, gatewayPost, setupTest, TEST_GATEWAY_SECRET } from "./fixtures.helpers";
import { hashToken } from "../functions/lib/crypto";
import { TEXTS_GROUP_CLIENT_ID } from "../functions/textGroups";
import { SCOPE_PRIVATE } from "../functions/lib/consentScopes";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";

/**
 * TEX IN A GROUP CHAT: WHO COUNTS, AND WHAT THE CHAT MAY REACH.
 *
 * The rule (`functions/textGroups.ts`): every participant but the line must be
 * a phone linked by code, and the chat reaches one shared workspace every one
 * of them is a member of, at team tier, while all of them still are. These
 * tests spend the grant on the real `/gateway/session` route, because a grant
 * that is minted but resolves wider than the chat is the failure that matters.
 */

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const LINE = "+15555550001";
const GROUP = "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const ADA = "+15555550100";
const BO = "+15555550111";
const CY = "+15555550122";
const STRANGER = "+15555550199";

type T = ReturnType<typeof setupTest>;

async function agentPost(t: T, path: string, body: unknown, secret: string | null = AGENT_SECRET) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (secret !== null) headers.Authorization = `Bearer ${secret}`;
  const response = await t.fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: response.status, body: JSON.parse(await response.text()) as Record<string, unknown> };
}

/** A person with a personal workspace and a phone linked by code. */
async function texter(t: T, name: string, phone: string) {
  const userId = await createUser(t, `${name}@example.invalid`);
  const workspaceId = await createWorkspace(t, userId, name, { kind: "personal" });
  const { code } = await asUser(t, userId).action(api.functions.textLinks.startPhoneLink, { phone });
  const linked = await agentPost(t, "/agent-texts/link", { phone, code });
  expect(linked.body.status).toBe("linked");
  return { userId, workspaceId };
}

async function turn(t: T, sender: string, participants: string[], extra: Record<string, unknown> = {}) {
  return (await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender, participants, mint: true, ...extra })).body;
}

async function resolves(t: T, accessToken: string) {
  const response = await sessionSaid(t, { accessToken });
  const body = JSON.parse(await response.text()) as { session: Record<string, unknown> | null };
  return body.session as null | {
    clientId: string;
    scopes: string[];
    defaultWorkspaceId: string;
    texChatId?: string;
    workspaces: Array<{ workspaceId: string; slug?: string; role?: string; grantedNames?: string[]; setupOnly?: true }>;
  };
}

/** Ada, Bo and Cy, all linked, with one shared workspace Bo owns and the others are in. */
async function crew(t: T) {
  const ada = await texter(t, "ada", ADA);
  const bo = await texter(t, "bo", BO);
  const cy = await texter(t, "cy", CY);
  const studio = await createWorkspace(t, bo.userId, "studio", { kind: "shared" });
  await addMember(t, studio, ada.userId, "editor");
  await addMember(t, studio, cy.userId, "member");
  return { ada, bo, cy, studio };
}

describe("the door", () => {
  test("refuses without the agent worker's own secret", async () => {
    const t = setupTest();
    for (const secret of [null, "wrong", TEST_GATEWAY_SECRET]) {
      expect((await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender: ADA, participants: [ADA] }, secret)).status).toBe(401);
    }
  });

  test("a sender who isn't in the chat's own list is refused", async () => {
    const t = setupTest();
    await crew(t);
    expect(await turn(t, ADA, [BO, CY, LINE])).toEqual({ status: "refused" });
  });
});

describe("who counts", () => {
  test("a sender nobody linked is told once, and nothing is minted", async () => {
    const t = setupTest();
    await crew(t);
    expect(await turn(t, STRANGER, [ADA, BO, STRANGER, LINE])).toEqual({ status: "unknown_sender", tell: true });
    expect(await turn(t, STRANGER, [ADA, BO, STRANGER, LINE])).toEqual({ status: "unknown_sender", tell: false });
    const grants = await t.run(async (ctx) => await ctx.db.query("oauthGrants").collect());
    expect(grants.filter((grant) => grant.clientId === TEXTS_GROUP_CLIENT_ID)).toHaveLength(0);
    // The number itself is never stored.
    const groups = await t.run(async (ctx) => await ctx.db.query("textGroups").collect());
    expect(JSON.stringify(groups)).not.toContain(STRANGER);
    expect(JSON.stringify(groups)).not.toContain(GROUP);
  });

  test("one participant nobody linked means no notes for anyone", async () => {
    const t = setupTest();
    await crew(t);
    expect(await turn(t, ADA, [ADA, BO, STRANGER, LINE])).toEqual({ status: "no_shared" });
  });

  test("an entry that isn't a phone number counts as somebody unknown, never as nobody", async () => {
    const t = setupTest();
    await crew(t);
    expect(await turn(t, ADA, [ADA, BO, "someone@example.invalid", LINE])).toEqual({ status: "no_shared" });
    expect(await turn(t, ADA, [ADA, BO, 42 as unknown as string, LINE])).toEqual({ status: "no_shared" });
  });

  test("only the line the message came in on is Tex: another of our numbers is a stranger", async () => {
    const t = setupTest();
    await crew(t);
    expect(await turn(t, ADA, [ADA, BO, "+15555550002", LINE])).toEqual({ status: "no_shared" });
  });

  test("a person with texting paused counts as unknown", async () => {
    const t = setupTest();
    const { bo } = await crew(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("phoneSignInPauses", { userId: bo.userId, pausedAt: Date.now() } as never);
    });
    expect(await turn(t, ADA, [ADA, BO, LINE])).toEqual({ status: "no_shared" });
  });
});

describe("what the chat reaches", () => {
  test("with no pinned workspace the one shared workspace is the chat's, introduced once, and the grant reaches only it, at team tier", async () => {
    const t = setupTest();
    const { ada, studio } = await crew(t);
    const first = await turn(t, ADA, [ADA, BO, CY, LINE]);
    expect(first).toMatchObject({ status: "ready", slug: "studio", intro: true, bound: false, reach: ["studio"], minted: true, handle: "ada" });
    // Everyone's handle by their number, so the chat's words are filed by name.
    expect([...(first.names as { phone: string; handle: string }[])].sort((x, y) => x.handle.localeCompare(y.handle))).toEqual([
      { phone: ADA, handle: "ada" },
      { phone: BO, handle: "bo" },
      { phone: CY, handle: "cy" },
    ]);
    const session = await resolves(t, first.accessToken as string);
    expect(session?.clientId).toBe(TEXTS_GROUP_CLIENT_ID);
    expect(session?.defaultWorkspaceId).toBe(studio);
    expect(session?.workspaces.map((entry) => entry.workspaceId)).toEqual([studio]);
    // Not Ada's personal workspace, never the private tier, and no granted names.
    expect(JSON.stringify(session?.workspaces)).not.toContain(String(ada.workspaceId));
    expect(session?.scopes).not.toContain(SCOPE_PRIVATE);
    expect(session?.workspaces[0]?.grantedNames).toBeUndefined();

    const second = await turn(t, ADA, [ADA, BO, CY, LINE]);
    expect(second).toMatchObject({ status: "ready", intro: false, bound: false });
  });

  test("an owner who tags Tex still gets team tier", async () => {
    const t = setupTest();
    await crew(t);
    const answer = await turn(t, BO, [ADA, BO, CY, LINE]);
    const session = await resolves(t, answer.accessToken as string);
    expect(session?.scopes).not.toContain(SCOPE_PRIVATE);
  });

  test("a member who only views gets a grant that cannot write", async () => {
    const t = setupTest();
    await crew(t);
    const answer = await turn(t, CY, [ADA, BO, CY, LINE]);
    const session = await resolves(t, answer.accessToken as string);
    expect(session?.scopes.some((scope) => scope.includes("write"))).toBe(false);
  });

  test("personal workspaces never count, even when everyone is in one", async () => {
    const t = setupTest();
    const ada = await texter(t, "ada", ADA);
    const bo = await texter(t, "bo", BO);
    await addMember(t, ada.workspaceId, bo.userId, "member");
    expect(await turn(t, ADA, [ADA, BO, LINE])).toEqual({ status: "no_shared" });
  });

  test("a workspace only some of them share is not offered", async () => {
    const t = setupTest();
    const { ada, bo } = await crew(t);
    const side = await createWorkspace(t, bo.userId, "side", { kind: "shared" });
    await addMember(t, side, ada.userId, "editor");
    // Cy isn't in @side, so the chat of all three is offered @studio alone.
    expect(await turn(t, ADA, [ADA, BO, CY, LINE])).toMatchObject({ status: "ready", slug: "studio" });
  });

  test("with no pinned workspace and several shared, the first by name is used; nobody is asked to pick or to say use", async () => {
    const t = setupTest();
    const { ada, bo, cy } = await crew(t);
    const ops = await createWorkspace(t, bo.userId, "ops", { kind: "shared" });
    await addMember(t, ops, ada.userId, "editor");
    await addMember(t, ops, cy.userId, "member");
    const answer = await turn(t, ADA, [ADA, BO, CY, LINE]);
    expect(answer).toMatchObject({ status: "ready", slug: "ops", reach: ["ops"], bound: false });
    expect((await resolves(t, answer.accessToken as string))?.defaultWorkspaceId).toBe(ops);
    // "Tex, use @slug" is gone from the door: the command is not one.
    const refused = await agentPost(t, "/agent-texts/group", { line: LINE, groupId: GROUP, sender: ADA, participants: [ADA, BO, CY, LINE], mint: false, command: { kind: "use", slug: "studio" } });
    expect(refused.status).toBe(400);
  });

  test("a bound workspace someone new doesn't share is refused to a viewer's tag and a routine, never used at team tier", async () => {
    const t = setupTest();
    await crew(t);
    expect(await turn(t, ADA, [ADA, BO, CY, LINE])).toMatchObject({ status: "ready", slug: "studio" });
    await texter(t, "di", STRANGER);
    expect(await turn(t, CY, [ADA, BO, CY, STRANGER, LINE])).toEqual({ status: "no_shared" });
    expect(await turn(t, ADA, [ADA, BO, CY, STRANGER, LINE], { routine: true })).toEqual({ status: "no_shared" });
  });

  test("a bound workspace someone new doesn't share is answered from a home, and with no pinned workspace there is none", async () => {
    const t = setupTest();
    await crew(t);
    expect(await turn(t, ADA, [ADA, BO, CY, LINE])).toMatchObject({ status: "ready", slug: "studio", intro: true });
    await texter(t, "di", STRANGER);
    // The Harbor Care chat of 2026-10-29, as E1 answers it (2026-10-31): not everyone shares the workspace, so the chat
    // is answered from its home in @context-lc (`lib/textGroupHomeOnly.ts`). This deployment has no pin: no guest mode.
    expect(await turn(t, ADA, [ADA, BO, CY, STRANGER, LINE])).toMatchObject({ status: "no_shared" });
    expect(await turn(t, STRANGER, [ADA, BO, CY, STRANGER, LINE])).not.toMatchObject({ guest: expect.anything() });
  });
});

describe("a grant follows the chat while it lives", () => {
  test("removing any co-viewer from the workspace stops the grant at once", async () => {
    const t = setupTest();
    const { cy, studio } = await crew(t);
    const answer = await turn(t, ADA, [ADA, BO, CY, LINE]);
    expect(await resolves(t, answer.accessToken as string)).not.toBeNull();
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace_user", (q) => q.eq("workspaceId", studio).eq("userId", cy.userId))
        .unique();
      await ctx.db.delete(row!._id);
    });
    expect(await resolves(t, answer.accessToken as string)).toBeNull();
  });

  test("muting the chat stops the grant, and only start lifts it", async () => {
    const t = setupTest();
    await crew(t);
    const answer = await turn(t, ADA, [ADA, BO, CY, LINE]);
    expect(await turn(t, CY, [ADA, BO, CY, LINE], { command: { kind: "stop" } })).toEqual({ status: "stopped" });
    expect(await resolves(t, answer.accessToken as string)).toBeNull();
    expect(await turn(t, ADA, [ADA, BO, CY, LINE])).toEqual({ status: "muted" });
    expect(await turn(t, ADA, [ADA, BO, CY, LINE], { command: { kind: "start" } })).toEqual({ status: "started" });
    expect(await turn(t, ADA, [ADA, BO, CY, LINE])).toMatchObject({ status: "ready" });
  });

  test("a group grant with no chat on it resolves to nothing", async () => {
    const t = setupTest();
    const { ada, studio } = await crew(t);
    const token = "cat_forged_group_grant_without_a_chat";
    await t.run(async (ctx) => {
      await ctx.db.insert("oauthClients", {
        clientId: TEXTS_GROUP_CLIENT_ID,
        clientName: "Tex (group chats)",
        redirectUris: [],
        hashedClientSecret: null,
        tokenEndpointAuthMethod: "none",
        grantTypes: [],
        responseTypes: [],
        createdAt: Date.now(),
      });
      await ctx.db.insert("oauthGrants", {
        workspaceId: studio as Id<"workspaces">,
        userId: ada.userId,
        clientId: TEXTS_GROUP_CLIENT_ID,
        scopes: ["context:read"],
        hashedRefreshToken: await hashToken("unused"),
        hashedAccessToken: await hashToken(token),
        accessTokenExpiresAt: Date.now() + 60_000,
        status: "active",
        createdAt: Date.now(),
      });
    });
    expect(await resolves(t, token)).toBeNull();
  });

  /*
    OVERLAPPING TURNS DO NOT CUT EACH OTHER OFF (2026-11-08). A person's job report turn in a Tex Devs chat was minted,
    and half a second later that person's other job minted for its next pass; the mint replaced the grant's only token,
    so the report's model check found no grant, the gateway said "no model" and the finished job's result was never
    texted. A replaced token now stays good until its own expiry, as a 1:1 texting token's does.
  */
  test("a new turn's token does not cut off the tagger's turn still running in that chat", async () => {
    const t = setupTest();
    const { ada } = await crew(t);
    const first = await turn(t, ADA, [ADA, BO, CY, LINE]);
    const second = await turn(t, ADA, [ADA, BO, CY, LINE]);
    expect(await resolves(t, first.accessToken as string)).not.toBeNull();
    expect(await resolves(t, second.accessToken as string)).not.toBeNull();
    const started = await t.mutation(internal.functions.builtinModel.startBuiltinTurn, {
      hashedAccessToken: await hashToken(first.accessToken as string),
      expectedWorkspaceId: null,
    });
    expect(started).toMatchObject({ allowed: true });
    const usage = await t.run(async (ctx) => await ctx.db.query("jevUsage" as never).collect());
    expect([...new Set((usage as Array<{ workspaceId: string }>).map((row) => row.workspaceId))]).toEqual([ada.workspaceId]);
  });

  test("and the replaced token ends at its own expiry", async () => {
    const t = setupTest();
    await crew(t);
    const first = await turn(t, ADA, [ADA, BO, CY, LINE]);
    await turn(t, ADA, [ADA, BO, CY, LINE]);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("textsEarlierTokens").collect()) await ctx.db.patch(row._id, { expiresAt: Date.now() - 1 });
    });
    expect(await resolves(t, first.accessToken as string)).toBeNull();
    expect(
      await t.mutation(internal.functions.builtinModel.startBuiltinTurn, { hashedAccessToken: await hashToken(first.accessToken as string), expectedWorkspaceId: null }),
    ).toBeNull();
  });

  test("and it is the grant's, so it ends the moment the grant does", async () => {
    const t = setupTest();
    await crew(t);
    const first = await turn(t, ADA, [ADA, BO, CY, LINE]);
    await turn(t, ADA, [ADA, BO, CY, LINE]);
    await t.run(async (ctx) => {
      for (const grant of await ctx.db.query("oauthGrants").collect()) {
        if (grant.clientId === TEXTS_GROUP_CLIENT_ID) await ctx.db.patch(grant._id, { status: "revoked", revokedAt: Date.now() });
      }
    });
    expect(await resolves(t, first.accessToken as string)).toBeNull();
  });

  test("and another person's turn never makes a token of theirs", async () => {
    const t = setupTest();
    await crew(t);
    const ada = await turn(t, ADA, [ADA, BO, CY, LINE]);
    const bo = await turn(t, BO, [ADA, BO, CY, LINE]);
    expect(await t.run(async (ctx) => (await ctx.db.query("textsEarlierTokens").collect()).length)).toBe(0);
    const adaSession = await resolves(t, ada.accessToken as string);
    const boSession = await resolves(t, bo.accessToken as string);
    expect(adaSession).not.toBeNull();
    expect(boSession).not.toBeNull();
  });
});

describe("who the usage counts as texting, with no workspace pinned (`lib/groupTexter.ts`)", () => {
  // Sabotage: pass `ownText: true` in `singleWorkspaceTurn` and this fails.
  test("a member's own text, not a check-in or a job's report run as them", async () => {
    const t = setupTest();
    const { ada } = await crew(t);
    const texted = async () => (await t.query(internal.functions.usagePeople.exportRows, { since: Date.now() - 86_400_000 })).groupTexts.map((row: { userId: string }) => row.userId);
    const finish = async (extra: Record<string, unknown> = {}) => {
      const answer = await turn(t, ADA, [ADA, BO, CY, LINE], extra);
      expect(answer).toMatchObject({ status: "ready", slug: "studio" });
      expect(await t.mutation(internal.functions.agentTurns.recordAgentTurn, { hashedAccessToken: await hashToken(answer.accessToken as string), expectedWorkspaceId: null, provider: "builtin", model: "fake-model", outcome: "answered", ms: 1, modelMs: 1, toolMs: 0, rounds: 1, inputTokens: 1, outputTokens: 1, kind: "group", trace: [] })).toBe(true);
    };
    await finish({ routine: true });
    await finish({ routine: true, asked: true });
    expect(await texted()).toEqual([]);
    await finish();
    expect(await texted()).toEqual([ada.userId]);
  });
});

describe("what a turn is charged to", () => {
  test("the tagger's own personal workspace, never the chat's", async () => {
    const t = setupTest();
    const { ada } = await crew(t);
    const answer = await turn(t, ADA, [ADA, BO, CY, LINE]);
    const hashedAccessToken = await hashToken(answer.accessToken as string);
    await t.mutation(internal.functions.builtinModel.startBuiltinTurn, { hashedAccessToken, expectedWorkspaceId: null });
    const usage = await t.run(async (ctx) => await ctx.db.query("jevUsage" as never).collect());
    const charged = new Set((usage as Array<{ workspaceId: string }>).map((row) => row.workspaceId));
    expect([...charged]).toEqual([ada.workspaceId]);
  });
});

describe("Tex's setup in a group chat", () => {
  afterEach(() => vi.unstubAllEnvs());

  /** The pinned workspace, made the way it really is: shared, by staff (`pinnedContext.test.ts`). */
  async function pin(t: T) {
    vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid");
    const staff = await createUser(t, "staff@example.invalid");
    await createWorkspace(t, staff, "staff-personal");
    return await createWorkspace(t, staff, PINNED_CONTEXT_SLUG, { kind: "shared", displayName: "Context" });
  }

  // Since 2026-10-31 a chat is bound to nothing: its grant is on the pin (its home, an editor's, read as a chat) and the
  // shared workspaces everyone in the chat shares follow it as rows of their own (`textGroupReach.test.ts`).
  test("the grant is the chat's home in the pin first, then the workspace everyone shares at the lowest role there", async () => {
    const t = setupTest();
    const pinned = await pin(t);
    const { ada, studio } = await crew(t);
    // A run nobody asked for reads the chat's reach; a text reads its asker's (`textGroupAskerReach.test.ts`).
    const answer = await turn(t, ADA, [ADA, BO, CY, LINE], { routine: true });
    expect(answer).toMatchObject({ status: "ready", slug: PINNED_CONTEXT_SLUG, reach: ["studio"] });
    const session = await resolves(t, answer.accessToken as string);
    expect(session?.defaultWorkspaceId).toBe(pinned);
    expect(session?.workspaces.map((entry) => entry.workspaceId)).toEqual([pinned, studio]);
    expect(session?.workspaces[0]).toMatchObject({ slug: PINNED_CONTEXT_SLUG, role: "editor", homeOnly: true });
    expect((session?.workspaces[0] as { chatHome?: string } | undefined)?.chatHome).toMatch(/^tex\/groups\/[a-z]+-[a-z]+-[a-z]+$/);
    // Ada edits and Cy only views, so the whole chat only views @studio.
    expect(session?.workspaces[1]).toMatchObject({ slug: "studio", role: "member" });
    expect(session?.workspaces[1]?.grantedNames).toBeUndefined();
    expect(session?.scopes).not.toContain(SCOPE_PRIVATE);
    expect(JSON.stringify(session?.workspaces)).not.toContain(String(ada.workspaceId));
    // The chat's own Tex key, from its grant: the one object its turn may reach (`store/texRouting.js`).
    const chat = await t.run(async (ctx) => await ctx.db.query("textGroups").first());
    expect(session?.texChatId).toBe(chat?.groupKey);
  });

  // "Only me" (Dev2, 2026-11-12): a login its saver kept for themselves is used in a chat on their own tag alone. The
  // tagger rides on the token minted for that tag; an earlier token, kept alive for a turn still running, names nobody,
  // and another person's tag never makes it theirs.
  // Sabotage: drop the `ownTagToken` match in `controlPlane/session.ts` `ownTagOf` and the second check fails.
  test("a turn's token names its own tagger, and only that token does", async () => {
    const t = setupTest();
    await pin(t);
    const { ada, bo } = await crew(t);
    const first = await turn(t, ADA, [ADA, BO, CY, LINE]);
    expect((await resolves(t, first.accessToken as string)) as unknown).toMatchObject({ texTaggerId: ada.userId });
    const second = await turn(t, BO, [ADA, BO, CY, LINE]);
    expect((await resolves(t, second.accessToken as string)) as unknown).toMatchObject({ texTaggerId: bo.userId });
    // Each asker's turns are on a grant of their own (`textGroupHomeOnly.ts`): Bo's tag never makes Ada's token his.
    expect((await resolves(t, first.accessToken as string)) as unknown).toMatchObject({ texTaggerId: ada.userId });
    await turn(t, ADA, [ADA, BO, CY, LINE]);
    const earlier = (await resolves(t, first.accessToken as string)) as { texTaggerId?: string } | null;
    if (earlier !== null) expect(earlier.texTaggerId).toBeUndefined();
  });

  // Staff in a group (Dev, 2026-12-21): a group's session is the room's, so Tex learns its tagger is staff only from
  // Context's own staff list. Only the tagger's own token says so, and never for anyone else.
  // Sabotage: drop `texTaggerStaff` in `controlPlane/session.ts` `resolveGrant` and the first check fails.
  test("a staff tagger's own turn says they are staff, and nobody else's does", async () => {
    const t = setupTest();
    await pin(t);
    vi.stubEnv(ADMIN_EMAILS_ENV_VAR, "staff@example.invalid, ada@example.invalid");
    await crew(t);
    const adas = await turn(t, ADA, [ADA, BO, CY, LINE]);
    expect((await resolves(t, adas.accessToken as string)) as unknown).toMatchObject({ texTaggerStaff: true });
    const bos = (await resolves(t, (await turn(t, BO, [ADA, BO, CY, LINE])).accessToken as string)) as { texTaggerStaff?: true } | null;
    expect(bos?.texTaggerStaff).toBeUndefined();
    // An earlier token of Ada's, once Bo has tagged, names nobody, so it says nobody is staff either.
    const earlier = (await resolves(t, adas.accessToken as string)) as { texTaggerId?: string; texTaggerStaff?: true } | null;
    if (earlier !== null && earlier.texTaggerId === undefined) expect(earlier.texTaggerStaff).toBeUndefined();
  });

  // A group chat's turn never reads anyone's account (decided by the owner, 2026-11-26: "ask your personal Tex" is deleted,
  // so the `asker` form of `/gateway/agent/identity` is refused for every group token, the tagger's own included).
  // Sabotage: restore the `asker` branch (`askerIdentityHandler` on the group grant's own tag) and the answers below
  // carry the tagger's handle and phone, so this fails.
  test("a turn's own tag never reads its tagger's account, nor anybody else's", async () => {
    const t = setupTest();
    await pin(t);
    await crew(t);
    const asker = async (accessToken: unknown) => {
      const response = await gatewayPost(t, "/gateway/agent/identity", { accessToken, asker: true });
      return ((await response.json()) as { identity: unknown }).identity;
    };
    const first = await turn(t, ADA, [ADA, BO, CY, LINE]);
    expect(await asker(first.accessToken)).toBeNull();
    const second = await turn(t, BO, [ADA, BO, CY, LINE]);
    expect(await asker(second.accessToken)).toBeNull();
    expect(await asker("cat_unknown_token_000000000000000000")).toBeNull();
    expect(await asker(42)).toBeNull();
  });

  test("the setup-only pin is never a mailbox's workspace", async () => {
    const t = setupTest();
    const pinned = await pin(t);
    await crew(t);
    const answer = await turn(t, ADA, [ADA, BO, CY, LINE]);
    const hashedAccessToken = await hashToken(answer.accessToken as string);
    const join = (workspaceId: string) =>
      t.mutation(internal.functions.noteMail.joinMailbox, { hashedAccessToken, workspaceId, path: "ai/production/texting-assistant.md", name: "tex", mailboxId: "mb_abcdefgh" });
    expect(await join(String(pinned))).toEqual({ ok: false, error: "refused" });
  });
});

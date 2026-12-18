/**
 * The Lab in Tex's Worker asks the control plane who its caller is (`functions/labWho.ts`, routes in
 * `lib/gatewayRoutes/labWho.ts`, the clean Tex/Context split, 2026-11-29). Pinned: only the agent Worker's secret
 * opens the routes; a dead token is refused; a live grant is named with its handle, and is a developer only when it
 * is the person's own AI client, they own or edit the pinned context, and they are staff; page and shared answer
 * developers only.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * ## Sabotage record (temporary local edits, reverted, 2026-11-29)
 *
 *   `developsOnTex` skipping the staff check     1 failed ("a member of the pinned context ... is not a developer")
 *   the routes behind no secret                  1 failed ("only the agent Worker's secret opens them")
 *   `toolStats` skipping the developer check     1 failed ("a member of the pinned context ... is not a developer")
 *   `mine` answering developer: true for anyone   1 failed ("a signed-in session asks about itself ...")
 *
 * (2026-11-30) The Lab ledger door's reach (`/gateway/tex/lab-reach`, `labReaches`):
 *   `labReaches` answering true for any person     1 failed ("reaches ... and nothing else")
 *   `reaches` skipping the developer check          1 failed ("a caller who is not a developer ...")
 *
 * (2026-12-01) A test chat's own 1:1 (`/agent-texts/lab-own-chat`, `ownChat`):
 *   `ownChat` taking any live caller                1 failed ("a caller who is not a developer is refused ...")
 *
 * (2026-12-01) Whose line a connection is (`/agent-texts/own-line`, `ownLine`), for `manage tex_line`:
 *   `ownLine` taking the oldest link                1 failed ("any person gets their own newest number ...")
 *
 * (2026-12-04) Every chat's ledger owner, for the gateway's counts door (`/gateway/tex/lab-all-chats`, `allChats`):
 *   `allChats` skipping the developer check         2 failed ("a member of the pinned context ... refused, with no owners",
 *                                                   "a context_* client grant of a staff developer is refused ...")
 *
 * (2026-12-16) Autonomous bot runner seats (`context_bot_runner_<bot>`):
 *   `developsOnTex` without `isBotRunnerClient`     1 failed ("a staff developer's bot-runner grant is a developer ...")
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { addMember, asUser, createUser, createWorkspace, gatewayPost } from "./fixtures.helpers";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ACCESS_A, ACCESS_B, seedConnectedClient, token, twoConnectedTenants } from "./controlPlane/fixtures.helpers";

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const STAFF = "staff@example.invalid";

beforeEach(() => vi.stubEnv("ADMIN_EMAILS", `${STAFF},alice@example.invalid`));
afterEach(() => vi.unstubAllEnvs());

type T = Awaited<ReturnType<typeof twoConnectedTenants>>["t"];

async function post(t: T, path: string, body: unknown, secret = AGENT_SECRET) {
  const response = await t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: response.status === 200 ? ((await response.json()) as Record<string, unknown>) : null };
}

async function world() {
  const tenants = await twoConnectedTenants();
  const staff = await createUser(tenants.t, STAFF);
  const pinned = await createWorkspace(tenants.t, staff, PINNED_CONTEXT_SLUG, { kind: "shared", displayName: "Context" });
  await addMember(tenants.t, pinned, tenants.alice, "editor", staff);
  await addMember(tenants.t, pinned, tenants.bob, "editor", staff);
  return tenants;
}

describe("the Lab asks who its caller is", () => {
  test("only the agent Worker's secret opens them", async () => {
    const { t } = await world();
    for (const path of ["/agent-texts/lab-who", "/agent-texts/lab-page", "/agent-texts/lab-shared", "/agent-texts/lab-tool-stats", "/agent-texts/lab-tex-stats", "/agent-texts/lab-own-chat", "/agent-texts/own-line"]) {
      expect((await post(t, path, { accessToken: ACCESS_A }, "not-the-secret")).status).toBe(401);
    }
  });

  test("a staff editor of the pinned context, on their own AI client, is a developer, named by handle", async () => {
    const { t, alice } = await world();
    const { body } = await post(t, "/agent-texts/lab-who", { accessToken: ACCESS_A });
    expect(body).toEqual({ status: "ok", userId: alice, handle: "alfa", developer: true });
  });

  test("a member of the pinned context who is not staff is not a developer, and page and shared refuse them", async () => {
    const { t, bob } = await world();
    expect((await post(t, "/agent-texts/lab-who", { accessToken: ACCESS_B })).body).toEqual({ status: "ok", userId: bob, handle: "alphabet", developer: false });
    expect((await post(t, "/agent-texts/lab-page", { accessToken: ACCESS_B })).body).toEqual({ status: "refused" });
    expect((await post(t, "/agent-texts/lab-shared", { accessToken: ACCESS_B })).body).toEqual({ status: "refused" });
    expect((await post(t, "/agent-texts/lab-tool-stats", { accessToken: ACCESS_B })).body).toEqual({ status: "refused" });
    expect((await post(t, "/agent-texts/lab-tex-stats", { accessToken: ACCESS_B })).body).toEqual({ status: "refused" });
  });

  test("a signed-in session asks about itself: a staff editor is a developer, a member who is not staff is not, nobody is refused", async () => {
    const { t, alice, bob } = await world();
    expect(await asUser(t, alice).query(api.functions.labWho.mine, {})).toEqual({ status: "ok", userId: alice, handle: "alfa", developer: true });
    expect(await asUser(t, bob).query(api.functions.labWho.mine, {})).toEqual({ status: "ok", userId: bob, handle: "alphabet", developer: false });
    expect(await t.query(api.functions.labWho.mine, {})).toEqual({ status: "refused" });
  });

  test("a dead token is refused, and a body with no token is a bad request", async () => {
    const { t } = await world();
    expect((await post(t, "/agent-texts/lab-who", { accessToken: "cat_not_a_real_token_0000000000" })).body).toEqual({ status: "refused" });
    expect((await post(t, "/agent-texts/lab-who", {})).body).toEqual({ status: "bad_request" });
  });

  test("a developer gets their Tex page and the chats shared with developers", async () => {
    const { t } = await world();
    const page = (await post(t, "/agent-texts/lab-page", { accessToken: ACCESS_A })).body;
    expect(page).not.toBeNull();
    expect(page).not.toEqual({ status: "refused" });
    expect((await post(t, "/agent-texts/lab-shared", { accessToken: ACCESS_A })).body).toEqual({ status: "ok", chats: [] });
    // Tex's own yeses (the Tex/Context split): a list of ids and times, at most 500, or nothing is read.
    expect((await post(t, "/agent-texts/lab-shared", { accessToken: ACCESS_A, said: [] })).body).toEqual({ status: "ok", chats: [] });
    for (const said of ["x", [{ userId: "Bad Id", sharedAt: 1 }], [{ userId: "abc", sharedAt: "1" }], Array(501).fill({ userId: "abc", sharedAt: 1 })]) {
      expect((await post(t, "/agent-texts/lab-shared", { accessToken: ACCESS_A, said })).body).toEqual({ status: "bad_request" });
    }
  });
});

describe("a Lab test chat finds its developer's own 1:1", () => {
  const PHONE_OLD = "+15555550101";
  const PHONE_NEW = "+15555550102";

  test("a developer gets their newest linked number and their personal workspace, and nobody else's", async () => {
    const { t, alice, bob, aliceWs } = await world();
    await t.run(async (ctx) => {
      await ctx.db.insert("phoneLinks", { userId: alice, phone: PHONE_OLD, linkedAt: 1 });
      await ctx.db.insert("phoneLinks", { userId: alice, phone: PHONE_NEW, linkedAt: 2 });
      await ctx.db.insert("phoneLinks", { userId: bob, phone: "+15555550103", linkedAt: 3 });
    });
    expect((await post(t, "/agent-texts/lab-own-chat", { accessToken: ACCESS_A })).body).toEqual({ status: "ok", phone: PHONE_NEW, personalWorkspaceId: aliceWs });
  });

  test("a caller who is not a developer is refused, even with a linked number, and a body naming someone else is not read", async () => {
    const { t, bob, alice } = await world();
    await t.run(async (ctx) => void (await ctx.db.insert("phoneLinks", { userId: bob, phone: "+15555550103", linkedAt: 3 })));
    expect((await post(t, "/agent-texts/lab-own-chat", { accessToken: ACCESS_B })).body).toEqual({ status: "refused" });
    expect((await post(t, "/agent-texts/lab-own-chat", { accessToken: ACCESS_B, userId: alice })).body).toEqual({ status: "refused" });
    expect((await post(t, "/agent-texts/lab-own-chat", {})).body).toEqual({ status: "bad_request" });
  });

  test("a developer with no linked number is told so", async () => {
    const { t } = await world();
    expect((await post(t, "/agent-texts/lab-own-chat", { accessToken: ACCESS_A })).body).toEqual({ status: "not_found" });
  });
});

describe("the Lab's counts, kept here with the turn log", () => {
  test("tool_stats counts the turn log for a developer, its window held to 1..90 days and its filters trimmed", async () => {
    const { t } = await world();
    expect((await post(t, "/agent-texts/lab-tool-stats", { accessToken: ACCESS_A, days: 7 })).body).toMatchObject({ status: "ok", stats: { days: 7, turns: 0, calls: 0 } });
    expect((await post(t, "/agent-texts/lab-tool-stats", { accessToken: ACCESS_A, days: 365, kind: " write.save ", model: "@cf/fake/model" })).body).toMatchObject({
      status: "ok",
      stats: { days: 90, kind: "write.save", model: "@cf/fake/model" },
    });
    const blank = (await post(t, "/agent-texts/lab-tool-stats", { accessToken: ACCESS_A, kind: "  ", model: 7 })).body?.stats as Record<string, unknown>;
    expect(blank.days).toBe(7);
    expect(blank).not.toHaveProperty("kind");
    expect(blank).not.toHaveProperty("model");
    expect((await post(t, "/agent-texts/lab-tool-stats", {})).body).toEqual({ status: "bad_request" });
  });

  test("tex_stats' totals answer a developer only, and carry no figures: those are Tex's Worker's", async () => {
    const { t } = await world();
    expect((await post(t, "/agent-texts/lab-tex-stats", { accessToken: ACCESS_A, days: 7 })).body).toEqual({ status: "ok", totals: { groups: 0, linkedPeople: 0 } });
    expect((await post(t, "/agent-texts/lab-tex-stats", { accessToken: "cat_not_a_real_token_0000000000" })).body).toEqual({ status: "refused" });
  });
});

describe("the Lab ledger door's reach, asked by the gateway", () => {
  const GROUP_MINE = "c".repeat(64);
  const GROUP_SHARED = "d".repeat(64);
  const GROUP_OTHER = "e".repeat(64);

  /** `POST /gateway/tex/lab-reach` on `token`, for `owner`. */
  /** The yeses Tex's Worker keeps and sends, as `sharedWorld` says them. */
  let kept: unknown = [];
  const reach = async (t: T, owner: unknown, token = ACCESS_A, said: unknown = kept) =>
    (await (await gatewayPost(t, "/gateway/tex/lab-reach", { accessToken: token, owner, ...(said !== undefined ? { said } : {}) })).json()) as { status: string };

  async function sharedWorld() {
    const tenants = await world();
    const { t, alice, bob } = tenants;
    const sam = await createUser(t, "sam@example.invalid");
    const samWs = await createWorkspace(t, sam, "samperson", { kind: "personal" });
    const kai = await createUser(t, "kai@example.invalid");
    const kaiWs = await createWorkspace(t, kai, "kaiperson", { kind: "personal" });
    // Sam shares with the developers; Kai never does.
    kept = [{ userId: sam, sharedAt: 5 }];
    await t.run(async (ctx) => {
      await ctx.db.insert("textGroups", { groupKey: GROUP_MINE, lastSeenAt: 10, homeUsers: [alice, bob] });
      await ctx.db.insert("textGroups", { groupKey: GROUP_SHARED, lastSeenAt: 11, homeUsers: [sam] });
      await ctx.db.insert("textGroups", { groupKey: GROUP_OTHER, lastSeenAt: 12, homeUsers: [sam, kai] });
    });
    return { ...tenants, sam, kai, samWs, kaiWs };
  }

  test("only the yeses Tex's Worker sends are counted (the Tex/Context split)", async () => {
    const { t, kai, samWs, kaiWs, aliceWs } = await sharedWorld();
    const said = [{ userId: kai, sharedAt: 3 }];
    expect(await reach(t, { person: kaiWs }, ACCESS_A, said)).toEqual({ status: "ok" });
    expect(await reach(t, { person: samWs }, ACCESS_A, said)).toEqual({ status: "refused" });
    expect(await reach(t, { person: samWs }, ACCESS_A, [])).toEqual({ status: "refused" });
    // Their own 1:1 needs no yes; a malformed list is refused whole.
    expect(await reach(t, { person: aliceWs }, ACCESS_A, [])).toEqual({ status: "ok" });
    for (const bad of [{}, [{ userId: kai }], [{ userId: "../x", sharedAt: 1 }], "kai"]) expect(await reach(t, { person: kaiWs }, ACCESS_A, bad)).toEqual({ status: "refused" });
  });

  test("reaches the developer's own 1:1, a group they are in, and the chats shared with developers, and nothing else", async () => {
    const { t, aliceWs, bobWs, samWs, kaiWs } = await sharedWorld();
    expect(await reach(t, { person: aliceWs })).toEqual({ status: "ok" });
    expect(await reach(t, { chat: GROUP_MINE })).toEqual({ status: "ok" });
    expect(await reach(t, { person: samWs })).toEqual({ status: "ok" });
    expect(await reach(t, { chat: GROUP_SHARED })).toEqual({ status: "ok" });
    // Not shown on the Lab page: a 1:1 never shared, a group one of whose people never said yes, a chat that is not there.
    expect(await reach(t, { person: kaiWs })).toEqual({ status: "refused" });
    expect(await reach(t, { person: bobWs })).toEqual({ status: "refused" });
    expect(await reach(t, { chat: GROUP_OTHER })).toEqual({ status: "refused" });
    expect(await reach(t, { chat: "f".repeat(64) })).toEqual({ status: "refused" });
    // A shared 1:1's workspace named as a chat, or a group's key as a person, is not the same owner.
    expect(await reach(t, { chat: samWs })).toEqual({ status: "refused" });
    expect(await reach(t, { person: GROUP_SHARED })).toEqual({ status: "refused" });
  });

  test("Tex's live dev shares, when sent, are the whole list: a group shared there needs no team rule, and an ended one reaches nothing", async () => {
    const { t, kai, aliceWs, samWs, kaiWs } = await sharedWorld();
    const now = Date.now();
    const reachShares = async (owner: unknown, shares: unknown) =>
      (await (await gatewayPost(t, "/gateway/tex/lab-reach", { accessToken: ACCESS_A, owner, said: kept, shares })).json()) as { status: string };
    const live = [
      { key: `u:${kai}`, sharedAt: now - 1000, until: now + 60_000 },
      { key: GROUP_OTHER, sharedAt: now - 1000, until: now + 60_000 },
    ];
    expect(await reachShares({ person: kaiWs }, live)).toEqual({ status: "ok" });
    expect(await reachShares({ chat: GROUP_OTHER }, live)).toEqual({ status: "ok" });
    // Sam's standing review yes counts for nothing once shares are sent, and neither does a share that ended.
    expect(await reachShares({ person: samWs }, live)).toEqual({ status: "refused" });
    expect(await reachShares({ chat: GROUP_SHARED }, live)).toEqual({ status: "refused" });
    expect(await reachShares({ person: kaiWs }, [{ key: `u:${kai}`, sharedAt: now - 2000, until: now - 1000 }])).toEqual({ status: "refused" });
    expect(await reachShares({ chat: GROUP_OTHER }, [])).toEqual({ status: "refused" });
    // The developer's own 1:1 stays theirs; a group they are in is read only while shared, like any other (Steve Jobs,
    // 2026-12-02). Sabotage: keep the own-group shortcut when shares are sent and the refused line fails.
    expect(await reachShares({ person: aliceWs }, [])).toEqual({ status: "ok" });
    expect(await reachShares({ chat: GROUP_MINE }, [])).toEqual({ status: "refused" });
    expect(await reachShares({ chat: GROUP_MINE }, [{ key: GROUP_MINE, sharedAt: now - 1000, until: now + 60_000 }])).toEqual({ status: "ok" });
    // A malformed list is refused whole.
    for (const bad of [{}, [{ key: GROUP_OTHER, sharedAt: 1 }], [{ key: "../x", sharedAt: 1, until: 2 }], "x"]) expect(await reachShares({ chat: GROUP_OTHER }, bad)).toEqual({ status: "refused" });
  });

  test("the Lab lists Tex's live dev shares, names a group's people, and lists a developer's own groups for the picker", async () => {
    const { t, kai } = await sharedWorld();
    const now = Date.now();
    const shares = [
      { key: `u:${kai}`, sharedAt: now - 2000, until: now + 60_000 },
      { key: GROUP_OTHER, sharedAt: now - 1000, until: now + 60_000 },
      { key: GROUP_SHARED, sharedAt: now - 3000, until: now - 1 },
      { key: "f".repeat(64), sharedAt: now - 1000, until: now + 60_000 },
    ];
    const listed = (await post(t, "/agent-texts/lab-shared", { accessToken: ACCESS_A, said: kept, shares })).body as { status: string; chats: Array<Record<string, unknown>> };
    expect(listed.status).toBe("ok");
    expect(listed.chats.map((c) => [c.key, c.kind, c.people, c.until])).toEqual([
      [GROUP_OTHER, "group", 2, now + 60_000],
      [`u:${kai}`, "1:1", 1, now + 60_000],
    ]);
    expect(listed.chats[0].sharedBy).toEqual(["samperson", "kaiperson"]);
    for (const bad of [[{ key: "Bad", sharedAt: 1, until: 2 }], Array(201).fill(shares[0])]) {
      expect((await post(t, "/agent-texts/lab-shared", { accessToken: ACCESS_A, shares: bad })).body).toEqual({ status: "bad_request" });
    }
    expect((await post(t, "/agent-texts/lab-who", { accessToken: ACCESS_A, chats: true })).body).toEqual({ status: "ok", chats: [{ key: GROUP_MINE, name: "Group chat", people: 2 }] });
    expect((await post(t, "/agent-texts/lab-who", { accessToken: ACCESS_B, chats: true })).body).toEqual({ status: "refused" });
  });

  test("a caller who is not a developer reaches nothing, not even their own", async () => {
    const { t, bobWs } = await sharedWorld();
    expect(await reach(t, { person: bobWs }, ACCESS_B)).toEqual({ status: "refused" });
    expect(await reach(t, { chat: GROUP_MINE }, ACCESS_B)).toEqual({ status: "refused" });
    expect(await reach(t, { person: bobWs }, "cat_not_a_real_token_0000000000")).toEqual({ status: "refused" });
  });

  test("an owner that is not exactly one bounded id is refused, and the route is closed without the gateway's secret", async () => {
    const { t, aliceWs } = await sharedWorld();
    for (const owner of [null, {}, { person: aliceWs, chat: GROUP_MINE }, { person: "../x" }, { person: 7 }, { workspace: aliceWs }, [aliceWs]]) {
      expect(await reach(t, owner)).toEqual({ status: "refused" });
    }
    expect((await gatewayPost(t, "/gateway/tex/lab-reach", { accessToken: ACCESS_A, owner: { person: aliceWs } }, { secret: null })).status).toBe(401);
  });
});

/*
 * The search bench door asks whether a grant is a Tex developer's (`/gateway/tex/lab-developer`): it asked the Lab
 * test chats' `who`, which left with them (2026-11-30), and refused every developer. Sabotage: answer `ok` for any
 * caller and "a member who is not staff..." fails; drop the route and every case fails.
 */
describe("the search bench asks whether its caller is a Tex developer", () => {
  const developer = async (t: T, accessToken: unknown, secret: string | null | undefined = undefined) =>
    await gatewayPost(t, "/gateway/tex/lab-developer", accessToken === undefined ? {} : { accessToken }, secret === undefined ? {} : { secret });

  test("a staff editor of the pinned context is one", async () => {
    const { t } = await world();
    expect(await (await developer(t, ACCESS_A)).json()).toEqual({ status: "ok" });
  });

  test("a member who is not staff, a dead token and a body without one are the same refusal, and the route needs the gateway's secret", async () => {
    const { t } = await world();
    for (const token of [ACCESS_B, "cat_not_a_real_token_0000000000", undefined, 7]) expect(await (await developer(t, token)).json()).toEqual({ status: "refused" });
    expect((await developer(t, ACCESS_A, null)).status).toBe(401);
  });
});

describe("any connection finds its own Tex line", () => {
  test("any person gets their own newest number and handle, developer or not", async () => {
    const { t, alice, bob } = await world();
    await t.run(async (ctx) => {
      await ctx.db.insert("phoneLinks", { userId: bob, phone: "+15555550111", linkedAt: 1 });
      await ctx.db.insert("phoneLinks", { userId: bob, phone: "+15555550112", linkedAt: 2 });
      await ctx.db.insert("phoneLinks", { userId: alice, phone: "+15555550113", linkedAt: 3 });
    });
    expect((await post(t, "/agent-texts/own-line", { accessToken: ACCESS_B })).body).toEqual({ status: "ok", userId: bob, handle: "alphabet", phone: "+15555550112" });
  });

  test("no linked number is not_found, a dead token is refused, never anyone the body names", async () => {
    const { t, alice } = await world();
    await t.run(async (ctx) => void (await ctx.db.insert("phoneLinks", { userId: alice, phone: "+15555550113", linkedAt: 3 })));
    expect((await post(t, "/agent-texts/own-line", { accessToken: ACCESS_B, userId: alice })).body).toEqual({ status: "not_found" });
    expect((await post(t, "/agent-texts/own-line", { accessToken: "cat_not_a_real_token_0000000000" })).body).toEqual({ status: "refused" });
    expect((await post(t, "/agent-texts/own-line", {})).body).toEqual({ status: "bad_request" });
  });
});

describe("the gateway's counts door lists every chat's ledger owner, for a developer", () => {
  const GROUP_OLD = "1".repeat(64);
  const GROUP_NEW = "2".repeat(64);

  /** `POST /gateway/tex/lab-all-chats` `body`, through the gateway's secret. */
  const listAll = async (t: T, body: unknown) => (await (await gatewayPost(t, "/gateway/tex/lab-all-chats", body)).json()) as Record<string, unknown>;

  /** Two group chats and two linked numbers, so an unfiltered answer would show every owner. */
  async function seedChats(t: T, alice: Id<"users">, bob: Id<"users">) {
    await t.run(async (ctx) => {
      await ctx.db.insert("textGroups", { groupKey: GROUP_OLD, lastSeenAt: 10, homeUsers: [alice] });
      await ctx.db.insert("textGroups", { groupKey: GROUP_NEW, lastSeenAt: 30, homeUsers: [alice, bob] });
      await ctx.db.insert("phoneLinks", { userId: alice, phone: "+15555550121", linkedAt: 20 });
      await ctx.db.insert("phoneLinks", { userId: bob, phone: "+15555550122", linkedAt: 5 });
    });
  }

  test("a developer gets every group chat and every linked person's personal workspace, newest first", async () => {
    const { t, alice, bob, aliceWs, bobWs } = await world();
    await seedChats(t, alice, bob);
    expect(await listAll(t, { accessToken: ACCESS_A })).toEqual({
      status: "ok",
      owners: [{ chat: GROUP_NEW }, { person: aliceWs }, { chat: GROUP_OLD }, { person: bobWs }],
      cut: false,
    });
  });

  test("a member of the pinned context who is not staff, a dead token and a body with no token are all refused, with no owners", async () => {
    const { t, alice, bob } = await world();
    await seedChats(t, alice, bob);
    for (const body of [{ accessToken: ACCESS_B }, { accessToken: "cat_not_a_real_token_0000000000" }, {}]) {
      const answer = await listAll(t, body);
      expect(answer).toEqual({ status: "refused" });
      expect(answer).not.toHaveProperty("owners");
    }
  });

  test("a context_* client grant of a staff developer is refused, while that developer's own AI client is not", async () => {
    const { t, alice, bob, aliceWs } = await world();
    await seedChats(t, alice, bob);
    const CONTEXT_TOKEN = token("alice_context_client");
    await seedConnectedClient(t, { workspaceId: aliceWs, userId: alice, clientId: "context_tex_fixture", accessToken: CONTEXT_TOKEN });
    const refused = await listAll(t, { accessToken: CONTEXT_TOKEN });
    expect(refused).toEqual({ status: "refused" });
    expect(refused).not.toHaveProperty("owners");
    expect((await listAll(t, { accessToken: ACCESS_A })).status).toBe("ok");
  });
});

describe("the Lab's preview workflow on a preview", () => {
  const PREVIEW = {
    APP_ENV: "preview", PREVIEW_NAME: "pr42",
    APP_ORIGIN: "https://context-router-pr42.example-sub.workers.dev",
    CONVEX_CLOUD_URL: "https://example-deployment.convex.cloud",
  };
  test("a staff developer's console grant is a developer only on an isolated preview", async () => {
    const { t, alice, aliceWs } = await world();
    const CONSOLE_TOKEN = token("alice_console");
    for (const clientId of ["context_console", "context_tex_fixture"]) {
      await t.run((ctx) => ctx.db.insert("oauthClients", { clientId, clientName: clientId, redirectUris: [], hashedClientSecret: null, tokenEndpointAuthMethod: "none", grantTypes: [], responseTypes: [], createdAt: Date.now() }));
    }
    await seedConnectedClient(t, { workspaceId: aliceWs, userId: alice, clientId: "context_console", accessToken: CONSOLE_TOKEN });
    expect((await post(t, "/agent-texts/lab-who", { accessToken: CONSOLE_TOKEN })).body).toMatchObject({ status: "ok", developer: false });
    for (const [key, value] of Object.entries(PREVIEW)) vi.stubEnv(key, value);
    expect((await post(t, "/agent-texts/lab-who", { accessToken: CONSOLE_TOKEN })).body).toMatchObject({ status: "ok", developer: true });
    // Another of Context's own clients stays refused, preview or not.
    const OTHER = token("alice_context_other");
    await seedConnectedClient(t, { workspaceId: aliceWs, userId: alice, clientId: "context_tex_fixture", accessToken: OTHER });
    expect((await post(t, "/agent-texts/lab-who", { accessToken: OTHER })).body).toMatchObject({ status: "ok", developer: false });
  });
});

describe("autonomous bot runner seats (context_bot_runner_<bot>)", () => {
  async function seedClient(t: T, workspaceId: Id<"workspaces">, userId: Id<"users">, clientId: string, accessToken: string) {
    await t.run((ctx) =>
      ctx.db.insert("oauthClients", {
        clientId,
        clientName: clientId,
        redirectUris: [],
        hashedClientSecret: null,
        tokenEndpointAuthMethod: "none",
        grantTypes: [],
        responseTypes: [],
        createdAt: Date.now(),
      }),
    );
    await seedConnectedClient(t, { workspaceId, userId, clientId, accessToken });
  }

  test("a staff developer's bot-runner grant is a developer across lab-who, lab-developer, and lab-all-chats", async () => {
    const { t, alice, aliceWs } = await world();
    const BOT_TOKEN = token("alice_bot_runner_workhorse");
    await seedClient(t, aliceWs, alice, "context_bot_runner_workhorse", BOT_TOKEN);

    expect((await post(t, "/agent-texts/lab-who", { accessToken: BOT_TOKEN })).body).toEqual({
      status: "ok",
      userId: alice,
      handle: "alfa",
      developer: true,
    });
    expect(await (await gatewayPost(t, "/gateway/tex/lab-developer", { accessToken: BOT_TOKEN })).json()).toEqual({ status: "ok" });
    expect(await (await gatewayPost(t, "/gateway/tex/lab-all-chats", { accessToken: BOT_TOKEN })).json()).toEqual({
      status: "ok",
      owners: [],
      cut: false,
    });
  });

  test("a non-staff editor's bot-runner grant is refused", async () => {
    const { t, bob, bobWs } = await world();
    const BOB_BOT = token("bob_bot_runner_helper");
    await seedClient(t, bobWs, bob, "context_bot_runner_helper", BOB_BOT);

    expect((await post(t, "/agent-texts/lab-who", { accessToken: BOB_BOT })).body).toEqual({
      status: "ok",
      userId: bob,
      handle: "alphabet",
      developer: false,
    });
    expect(await (await gatewayPost(t, "/gateway/tex/lab-developer", { accessToken: BOB_BOT })).json()).toEqual({ status: "refused" });
    expect(await (await gatewayPost(t, "/gateway/tex/lab-all-chats", { accessToken: BOB_BOT })).json()).toEqual({ status: "refused" });
  });

  test("malformed bot-runner ids and other context_* clients stay refused for a staff developer", async () => {
    const { t, alice, aliceWs } = await world();
    for (const [label, clientId] of [
      ["empty_name", "context_bot_runner_"],
      ["bad_name", "context_bot_runner_BadBot"],
      ["tex_fixture", "context_tex_fixture"],
      ["prod_console", "context_console"],
    ] as const) {
      const accessToken = token(`alice_${label}`);
      await seedClient(t, aliceWs, alice, clientId, accessToken);
      expect((await post(t, "/agent-texts/lab-who", { accessToken })).body).toMatchObject({ status: "ok", developer: false });
      expect(await (await gatewayPost(t, "/gateway/tex/lab-developer", { accessToken })).json()).toEqual({ status: "refused" });
    }
  });
});

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  createUser,
  createWorkspace,
  drainScheduled,
  seedStorageBinding,
  setupTest,
  withoutFixtureSessions,
  type TestConvex,
} from "./fixtures.helpers";
import { OPENING_TEXTS_MS, SIGN_IN_CODE_TTL_MS, SIGN_IN_LINK_TTL_MS } from "../functions/textSignIn";

/**
 * THE SIGN-IN LINK TEX TEXTS ONCE A TEXTED SETUP'S NOTES ARE READY
 * (Dev2, 2026-10-18: "since it's coming from that number already, then it's
 * pre-authenticated").
 *
 * What must hold, since a link that signs in is a credential:
 *
 *  - none is issued until the workspace's storage answers and its folders are
 *    laid out, and none for a phone nobody links;
 *  - opening it signs nobody in: it texts a six-digit code to the phone it
 *    was texted to (from Tex's line here), and only that code, typed back,
 *    signs in that phone's account through the link's own sign-in, which
 *    reads the phone from the link's row (Q14, Sayo and Billy, 2026-11-30;
 *    Billy's conditions, 2026-12-01);
 *  - opening it shows the phone's last four digits only, so a forwarded link
 *    never reveals the number (Pass 19 F-10);
 *  - it opens as often as it is tapped, within a day (Dev, 2026-12-21), and texts another code only when none is live,
 *    so two openings at once text one; the code is good once, for that phone only;
 *  - the route sits behind the texting Worker's secret.
 *
 * ## Sabotage record (temporary local edits, reverted; failures measured)
 *
 *   `readyLink` ignoring the binding's status                             1
 *   `readyLink` ignoring the layout row                                   1
 *   `openByHash` ignoring `expiresAt`                                     1
 *   `openByHash` refusing a link opened before (as it did until 12-21)    4
 *   `openByHash` texting on every opening                                 2
 *   `openByHash` ignoring an opening that is texting right now            1
 *   `openByHash` never texting again after the first opening              2
 *   `open` minting and returning a ten-digit code again (auto-login)      5
 *   the ready route ignoring `nameFirstSetupOn` for `next`                1
 *   `open` returning the whole phone again                                2
 *   `openedLinkPhone` not refusing a link never opened                    1
 *   `linkSignIn` not holding the phone to the link's own account          1
 */

const PHONE = "+15555550100";
// The six-digit code's own limits (ten minutes, five wrong tries) are held by phoneCodes.test.ts.
const OTHER_PHONE = "+15555550142";
const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";

beforeEach(async () => {
  vi.stubEnv("SITE_URL", "https://context.test");
  vi.stubEnv("CONVEX_SITE_URL", "https://context.test");
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    throw new Error(`network access attempted: ${String(input)}`);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function agentPost(t: TestConvex, body: unknown, secret: string | null = AGENT_SECRET) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (secret !== null) headers.Authorization = `Bearer ${secret}`;
  const response = await t.fetch("/agent-texts/ready", { method: "POST", headers, body: JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as Record<string, unknown> };
}

/** Someone set up by text: a held, linked phone and a personal workspace with a bucket on the way. */
async function texter(t: TestConvex, phone = PHONE, slug = "ada") {
  const userId = await createUser(t, `${slug}@home.example`);
  await t.run((ctx) => ctx.db.patch(userId, { phone, phoneVerificationTime: 1 }));
  const workspaceId = await createWorkspace(t, userId, slug, { kind: "personal" });
  await t.run((ctx) => ctx.db.insert("phoneLinks", { userId, phone, linkedAt: 1 }));
  await t.run((ctx) => ctx.db.insert("textSetups", { stage: "layout", userId, workspaceId, at: 1 }));
  return { userId, workspaceId };
}

async function ready(t: TestConvex, who: { userId: Id<"users">; workspaceId: Id<"workspaces"> }) {
  await seedStorageBinding(t, { workspaceId: who.workspaceId, boundBy: who.userId, status: "connected" });
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("textSetups").collect()) await ctx.db.delete(row._id);
  });
}

const tokenOf = (url: unknown) => /\/signin\/([0-9a-f]{64})$/.exec(String(url))?.[1] ?? null;

async function signIn(t: TestConvex, phone: string, code: string) {
  const result = await t.action(api.auth.signIn, { provider: "phone-verify", params: { phone, code } });
  await drainScheduled(t);
  return result;
}

/** The link page's sign-in: the link and the code typed back, never the phone (`textSignIn.ts`). */
async function linkSignIn(t: TestConvex, token: string, code: string) {
  const result = await t.action(api.auth.signIn, { provider: "text-sign-in-link", params: { token, code } });
  await drainScheduled(t);
  return result;
}

async function sessionUsers(t: TestConvex) {
  return await t.run(async (ctx) =>
    withoutFixtureSessions(await ctx.db.query("authSessions").collect()).map((row) => row.userId),
  );
}

describe("issuing the link", () => {
  test("only the texting Worker may ask", async () => {
    const t = setupTest();
    expect((await agentPost(t, { phone: PHONE }, null)).status).toBe(401);
    expect((await agentPost(t, { phone: PHONE }, "wrong-secret")).status).toBe(401);
  });

  test("waits for the storage to answer and the folders to be laid out, then names the Google card", async () => {
    const t = setupTest();
    const who = await texter(t);
    expect((await agentPost(t, { phone: PHONE })).body).toEqual({ status: "waiting" });

    await seedStorageBinding(t, { workspaceId: who.workspaceId, boundBy: who.userId, status: "connected" });
    // Answering, but its folders not laid out yet.
    expect((await agentPost(t, { phone: PHONE })).body).toEqual({ status: "waiting" });

    await ready(t, who);
    const answer = (await agentPost(t, { phone: PHONE })).body;
    expect(answer.status).toBe("ready");
    expect(tokenOf(answer.url)).not.toBeNull();
    const rows = await t.run((ctx) => ctx.db.query("textSignInLinks").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ phone: PHONE, userId: who.userId, next: "/console/@ada?settings=integrations" });
    // Only the hash is kept.
    expect(JSON.stringify(rows)).not.toContain(tokenOf(answer.url)!);
  });

  test("an unverified binding is still waiting", async () => {
    const t = setupTest();
    const who = await texter(t);
    await seedStorageBinding(t, { workspaceId: who.workspaceId, boundBy: who.userId, status: "unverified" });
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("textSetups").collect()) await ctx.db.delete(row._id);
    });
    expect((await agentPost(t, { phone: PHONE })).body).toEqual({ status: "waiting" });
  });

  test("says the about-you comes first only where name-first setup runs, and only to a Worker that asks", async () => {
    const t = setupTest();
    await ready(t, await texter(t));
    vi.stubEnv("TEX_NAME_FIRST_SETUP", "on");
    expect((await agentPost(t, { phone: PHONE, steps: ["about_you"] })).body.next).toBe("about_you");
    // A Worker that doesn't ask, or asks for something else, is answered as before.
    expect((await agentPost(t, { phone: PHONE })).body.next).toBeUndefined();
    expect((await agentPost(t, { phone: PHONE, steps: ["workspaces"] })).body.next).toBeUndefined();
    // Production until the first-session texts are signed off: Gmail first, as before, with its link.
    vi.stubEnv("TEX_NAME_FIRST_SETUP", "off");
    const off = (await agentPost(t, { phone: PHONE, steps: ["about_you"] })).body;
    expect(off.next).toBeUndefined();
    expect(tokenOf(off.url)).not.toBeNull();
  });

  test("a phone nobody links is told to stop asking, and gets no link", async () => {
    const t = setupTest();
    expect((await agentPost(t, { phone: PHONE })).body).toEqual({ status: "gone" });
    expect(await t.run((ctx) => ctx.db.query("textSignInLinks").collect())).toEqual([]);
  });
});

describe("opening the link", () => {
  const TEX = "https://tex-agent.test";
  let texted: { phone: string; code: string; auth: string | null }[];

  beforeEach(() => {
    texted = [];
    vi.stubEnv("TEX_AGENT_ORIGIN", TEX);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.origin !== TEX || url.pathname !== "/sign-in-code") throw new Error(`network access attempted: ${url}`);
      const body = JSON.parse(String(init?.body)) as { phone: string; code: string };
      texted.push({ ...body, auth: new Headers(init?.headers).get("authorization") });
      return Response.json({ status: "sent" });
    });
  });

  async function issued(t: TestConvex) {
    const who = await texter(t);
    await ready(t, who);
    const token = tokenOf((await agentPost(t, { phone: PHONE })).body.url)!;
    return { ...who, token };
  }

  test("texts a code from Tex's line to the phone it was texted to, and that code signs its account in", async () => {
    const t = setupTest();
    const { userId, token } = await issued(t);
    const opened = await t.action(api.functions.textSignIn.open, { token });
    expect(opened).toEqual({ status: "open", ending: "0100", next: "/console/@ada?settings=integrations", sent: "sent" });
    expect(texted).toHaveLength(1);
    expect(texted[0]).toMatchObject({ phone: PHONE, auth: `Bearer ${AGENT_SECRET}` });
    expect(texted[0]!.code).toMatch(/^\d{6}$/);
    // The page holds the link, not the number: the phone is looked up from the link's own row.
    expect((await linkSignIn(t, token, texted[0]!.code)).tokens).toBeTruthy();
    expect(await sessionUsers(t)).toEqual([userId]);
  });

  test("a forwarded link never shows the whole number: only its last four digits", async () => {
    const t = setupTest();
    const { token } = await issued(t);
    const opened = await t.action(api.functions.textSignIn.open, { token });
    const shown = JSON.stringify(opened);
    // Not the number, in any of its forms, nor more than its last four digits.
    for (const form of [PHONE, PHONE.slice(1), PHONE.slice(2), "5550100", "55550100"]) expect(shown).not.toContain(form);
    expect(opened).toMatchObject({ status: "open", ending: "0100" });
    expect(opened).not.toHaveProperty("phone");
  });

  test("the link's sign-in checks the code against the link's own phone", async () => {
    const t = setupTest();
    const { token } = await issued(t);
    // A second link for the same phone, never opened.
    const unopened = tokenOf((await agentPost(t, { phone: PHONE })).body.url)!;
    await t.action(api.functions.textSignIn.open, { token });
    const code = texted[0]!.code;
    // A token never issued, or a link never opened, signs nobody in, even with the phone's good code.
    expect((await linkSignIn(t, "b".repeat(64), code)).tokens).toBeNull();
    expect((await linkSignIn(t, unopened, code)).tokens).toBeNull();
    expect(await sessionUsers(t)).toEqual([]);
    // A code for another phone does not sign in through this link.
    await texter(t, OTHER_PHONE, "bea");
    expect((await linkSignIn(t, token, code === "000000" ? "000001" : "000000")).tokens).toBeNull();
    expect(await sessionUsers(t)).toEqual([]);
  });

  test("a phone that changed hands after the link was opened signs nobody in through it", async () => {
    const t = setupTest();
    const { userId, token } = await issued(t);
    await t.action(api.functions.textSignIn.open, { token });
    // The number now belongs to another account.
    const next = await createUser(t, "bea@home.example");
    await t.run(async (ctx) => {
      await ctx.db.patch(userId, { phone: undefined, phoneVerificationTime: undefined });
      for (const row of await ctx.db.query("phoneLinks").collect()) await ctx.db.delete(row._id);
      await ctx.db.patch(next, { phone: PHONE, phoneVerificationTime: 2 });
    });
    expect((await linkSignIn(t, token, texted[0]!.code)).tokens).toBeNull();
    expect(await sessionUsers(t)).toEqual([]);
  });

  test("asking again texts a fresh code to the link's own phone, and to no other", async () => {
    const t = setupTest();
    const { userId, token } = await issued(t);
    await t.action(api.functions.textSignIn.open, { token });
    expect(await t.action(api.functions.textSignIn.resend, { token })).toEqual({ status: "sent" });
    expect(texted.map((row) => row.phone)).toEqual([PHONE, PHONE]);
    expect((await linkSignIn(t, token, texted[1]!.code)).tokens).toBeTruthy();
    expect(await sessionUsers(t)).toEqual([userId]);
    // A token never issued is texted nothing.
    expect(await t.action(api.functions.textSignIn.resend, { token: "c".repeat(64) })).toEqual({ status: "failed" });
    expect(texted).toHaveLength(2);
  });

  test("a forwarded link signs nobody in: opening it hands back nothing that signs in", async () => {
    const t = setupTest();
    const { token } = await issued(t);
    const opened = await t.action(api.functions.textSignIn.open, { token });
    // Whoever opened it holds the phone and where it goes, and no code: the code went to the phone.
    expect(Object.keys(opened).sort()).toEqual(["ending", "next", "sent", "status"]);
    expect(await sessionUsers(t)).toEqual([]);
    // Nothing minted on opening: no ten-digit code is kept for the link.
    const rows = await t.run((ctx) => ctx.db.query("textSignInLinks").collect());
    expect(rows.every((row) => row.codeHash === undefined)).toBe(true);
    const guess = texted[0]!.code === "000000" ? "000001" : "000000";
    expect((await signIn(t, PHONE, guess)).tokens).toBeNull();
    expect((await signIn(t, PHONE, "0000000000")).tokens).toBeNull();
    expect(await sessionUsers(t)).toEqual([]);
  });

  const OPEN = { status: "open", ending: "0100", next: "/console/@ada?settings=integrations", sent: "sent" };

  test("two openings at once both ask for the code, one code is texted, and it signs in", async () => {
    const t = setupTest();
    const { userId, token } = await issued(t);
    // A browser that loads the page twice (2026-12-21): the second load was sent to the email sign-in.
    const both = await Promise.all([1, 2].map(() => t.action(api.functions.textSignIn.open, { token })));
    expect(both).toEqual([OPEN, OPEN]);
    expect(texted).toHaveLength(1);
    expect((await linkSignIn(t, token, texted[0]!.code)).tokens).toBeTruthy();
    expect(await sessionUsers(t)).toEqual([userId]);
  });

  test("opened again while its code is live texts nothing, and that code still signs in", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const { token } = await issued(t);
    await t.action(api.functions.textSignIn.open, { token });
    vi.setSystemTime(Date.now() + 5 * 60 * 1000);
    expect(await t.action(api.functions.textSignIn.open, { token })).toEqual(OPEN);
    expect(texted).toHaveLength(1);
    expect((await linkSignIn(t, token, texted[0]!.code)).tokens).toBeTruthy();
  });

  test("opened again once its code was used, ran out or was guessed at, it texts a fresh one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const { token } = await issued(t);
    const reopen = async () => {
      vi.setSystemTime(Date.now() + OPENING_TEXTS_MS);
      expect(await t.action(api.functions.textSignIn.open, { token })).toEqual(OPEN);
      return texted.at(-1)!.code;
    };
    const used = await reopen();
    expect((await linkSignIn(t, token, used)).tokens).toBeTruthy();
    // The link alone still signs nobody in: the used code is dead, and only the next one works.
    const next = await reopen();
    expect(texted).toHaveLength(2);
    if (next !== used) expect((await linkSignIn(t, token, used)).tokens).toBeNull();
    // Ten minutes on, that code has run out.
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    const guessed = await reopen();
    expect(texted).toHaveLength(3);
    for (let tries = 0; tries < 5; tries += 1) await linkSignIn(t, token, guessed === "000000" ? "000001" : "000000");
    await reopen();
    expect(texted).toHaveLength(4);
  });

  test("opening it over and over never texts past the hourly limit", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const { token } = await issued(t);
    for (let opening = 0; opening < 8; opening += 1) {
      await t.action(api.functions.textSignIn.open, { token });
      // Nobody types the code, and each one runs out before the next opening.
      await t.run(async (ctx) => {
        for (const row of await ctx.db.query("phoneCodes").collect()) await ctx.db.delete(row._id);
      });
      vi.setSystemTime(Date.now() + OPENING_TEXTS_MS);
    }
    expect(texted).toHaveLength(5);
    expect(await t.action(api.functions.textSignIn.open, { token })).toMatchObject({ status: "open", sent: "too_many" });
  });

  test("the code signs in once", async () => {
    const t = setupTest();
    const { token } = await issued(t);
    await t.action(api.functions.textSignIn.open, { token });
    expect((await signIn(t, PHONE, texted[0]!.code)).tokens).toBeTruthy();
    expect((await signIn(t, PHONE, texted[0]!.code)).tokens).toBeNull();
  });

  test("the code signs in no other phone", async () => {
    const t = setupTest();
    const { token } = await issued(t);
    await texter(t, OTHER_PHONE, "bea");
    await t.action(api.functions.textSignIn.open, { token });
    expect((await signIn(t, OTHER_PHONE, texted[0]!.code)).tokens).toBeNull();
    expect(await sessionUsers(t)).toEqual([]);
  });

  test("a link a day old is spent, and texts nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    const { token } = await issued(t);
    vi.setSystemTime(Date.now() + SIGN_IN_LINK_TTL_MS + 1);
    expect((await t.action(api.functions.textSignIn.open, { token })).status).toBe("spent");
    expect(texted).toEqual([]);
  });

  test("a token never issued, or of the wrong shape, is spent with nowhere to go", async () => {
    const t = setupTest();
    expect(await t.action(api.functions.textSignIn.open, { token: "a".repeat(64) })).toEqual({ status: "spent" });
    expect(await t.action(api.functions.textSignIn.open, { token: "not-a-token" })).toEqual({ status: "spent" });
    expect(texted).toEqual([]);
  });

  test("with no way to text a code, the link is opened and says so, and still signs nobody in", async () => {
    vi.stubEnv("TEX_AGENT_ORIGIN", "");
    const t = setupTest();
    const { token } = await issued(t);
    const opened = await t.action(api.functions.textSignIn.open, { token });
    expect(opened).toMatchObject({ status: "open", sent: "unavailable" });
    expect(await sessionUsers(t)).toEqual([]);
  });

  test("expired rows are swept", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = setupTest();
    await issued(t);
    vi.setSystemTime(Date.now() + SIGN_IN_LINK_TTL_MS + SIGN_IN_CODE_TTL_MS + 1);
    await t.mutation(internal.functions.textSignIn.purgeExpired, {});
    expect(await t.run((ctx) => ctx.db.query("textSignInLinks").collect())).toEqual([]);
  });
});

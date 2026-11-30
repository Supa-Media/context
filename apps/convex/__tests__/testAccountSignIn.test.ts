import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";
import { testAccountAddress } from "../functions/lib/testAccount";

/**
 * THE CUJ ACCOUNT ASKS FOR A CODE AND GETS ONE (2026-11-30).
 *
 * From 2026-11-11 the CUJ account had a provider of its own that never mailed
 * a code: asking for one minted nothing, while the page said "A new code is on
 * its way", and the bots reading its inbox waited for mail that was never
 * sent. Now it signs in like a customer. What must hold: asking mails a code
 * to its inbox through Resend; that code signs in to the existing CUJ account,
 * not a new one; a staff-issued code still works for it; and the invite-only
 * gate still refuses a stranger at the same moment.
 */

const CUJ = testAccountAddress() as string;
const ENV_KEYS = ["RESEND_API_KEY", "SITE_URL", "CONVEX_SITE_URL", "JWT_PRIVATE_KEY", "OPEN_SIGNUP"] as const;
let previous: Map<string, string | undefined>;
let realFetch: typeof globalThis.fetch;
let mailed: { to: string; code: string }[];

beforeEach(async () => {
  previous = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.RESEND_API_KEY = "re_test_not_a_real_key";
  // Invite-only, as production is: the CUJ account gets in because it exists.
  delete process.env.OPEN_SIGNUP;
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.JWT_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  process.env.SITE_URL = "https://context.invalid";
  process.env.CONVEX_SITE_URL = "https://context.invalid";
  mailed = [];
  realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== "https://api.resend.com/emails") throw new Error(`network access attempted: ${String(input)}`);
    const body = JSON.parse(String(init?.body)) as { to: string | string[]; subject: string };
    const to = Array.isArray(body.to) ? body.to[0]! : body.to;
    mailed.push({ to, code: body.subject.slice(0, body.subject.indexOf(" ")) });
    return new Response(JSON.stringify({ id: "email_test" }), { status: 200 });
  }) as typeof globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of ENV_KEYS) {
    const was = previous.get(key);
    if (was === undefined) delete process.env[key];
    else process.env[key] = was;
  }
});

async function seedCuj(t: TestConvex) {
  const userId = await createUser(t, CUJ);
  await createWorkspace(t, userId, "cuj-home", { kind: "personal" });
  return userId;
}

function userOf(token: string): string {
  const payload = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8")) as { sub: string };
  return payload.sub.split("|")[0]!;
}

describe("the CUJ account's sign-in code", () => {
  test("is mailed to its inbox when it asks, and signs in to the existing account", async () => {
    const t = setupTest();
    const userId = await seedCuj(t);
    await t.action(api.auth.signIn, { provider: "email", params: { email: CUJ } });
    expect(mailed).toHaveLength(1);
    expect(mailed[0]!.to).toBe(CUJ);
    expect(mailed[0]!.code).toMatch(/^\d{6}$/);
    const signed = await t.action(api.auth.signIn, { provider: "email", params: { email: CUJ, code: mailed[0]!.code } });
    expect(signed.tokens?.token).toBeTruthy();
    expect(userOf(signed.tokens!.token)).toBe(userId);
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users.filter((user) => user.email === CUJ)).toHaveLength(1);
  });

  test("works once", async () => {
    const t = setupTest();
    await seedCuj(t);
    await t.action(api.auth.signIn, { provider: "email", params: { email: CUJ } });
    const code = mailed[0]!.code;
    expect((await t.action(api.auth.signIn, { provider: "email", params: { email: CUJ, code } })).tokens).toBeTruthy();
    const again = await t.action(api.auth.signIn, { provider: "email", params: { email: CUJ, code } }).catch(() => null);
    expect(again?.tokens ?? null).toBeNull();
  });

  test("a code staff issue still signs it in, under the ordinary provider", async () => {
    const t = setupTest();
    const userId = await seedCuj(t);
    const issued = await t.mutation(internal.functions.signInCodes.issue, { email: CUJ });
    const signed = await t.action(api.auth.signIn, { provider: "email", params: { email: CUJ, code: issued.code } });
    expect(userOf(signed.tokens!.token)).toBe(userId);
    expect(mailed).toEqual([]);
  });

  test("the invite-only gate still refuses a stranger", async () => {
    const t = setupTest();
    await seedCuj(t);
    await t.action(api.auth.signIn, { provider: "email", params: { email: "stranger@context.invalid" } }).catch(() => null);
    expect(mailed.filter((mail) => mail.to === "stranger@context.invalid")).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { createUser, drainScheduled, setupTest, type TestConvex } from "./fixtures.helpers";
import { texAgentOrigin, textCodeFromTex } from "../functions/lib/texLineCodes";

/**
 * SIGN-IN CODES FROM TEX'S LINE (Billy, 2026-12-01, building requirement 8 of
 * the Tess and Nora meeting: "if the person has Tex, send the code from Tex
 * over text, and keep the email login too").
 *
 * What must hold:
 *
 *  - a phone linked for texting Tex gets its code from Tex's Worker, and
 *    Context's SMS sender is never asked; the code still signs in once, typed
 *    back, like any texted code;
 *  - a phone that does not text Tex never reaches Tex's Worker;
 *  - when Tex does not send it (no chat, a refusal, a timeout), the code goes
 *    by SMS instead, and the code Tex was handed no longer signs in;
 *  - the call carries the Worker's secret in a header and the code only in
 *    the body, to an https origin and nowhere else.
 *
 * Twilio and Tex's Worker are a fake `fetch`; the numbers are reserved fiction.
 *
 * ## Sabotage record (temporary local edits, reverted; failures measured)
 *
 *   `textCode` skipping the `textsTex` check (every phone to Tex)          1
 *   `textCode` not withdrawing the code when Tex does not send it          1
 *   `textCodeFromTex` treating any 200 as sent                             2
 */

const ORIGIN = "https://context.test";
const TEX = "https://tex-agent.test";
const PHONE = "+15555550100";
const SECRET = "test-agent-worker-secret-not-a-real-one";

type Call = { url: URL; body: string; auth: string | null };
let calls: Call[];
let texAnswer: () => Response | Promise<Response>;
let verifyApproves: string | null;

beforeEach(async () => {
  calls = [];
  texAnswer = () => Response.json({ status: "sent" });
  verifyApproves = null;
  vi.stubEnv("TWILIO_ACCOUNT_SID", "AC_test_not_real");
  vi.stubEnv("TWILIO_AUTH_TOKEN", "test-token-not-real");
  vi.stubEnv("TWILIO_VERIFY_SERVICE_SID", "VA_test_not_real");
  vi.stubEnv("TWILIO_MESSAGING_SERVICE_SID", "MG_test_not_real");
  vi.stubEnv("APP_ORIGIN", ORIGIN);
  vi.stubEnv("SITE_URL", ORIGIN);
  vi.stubEnv("CONVEX_SITE_URL", ORIGIN);
  vi.stubEnv("TEX_AGENT_ORIGIN", TEX);
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = typeof init?.body === "string" ? init.body : new URLSearchParams(init?.body as URLSearchParams).toString();
    calls.push({ url, body, auth: new Headers(init?.headers).get("authorization") });
    if (url.origin === TEX) return await texAnswer();
    if (url.host === "api.twilio.com") return new Response(JSON.stringify({ sid: "SM_fake" }), { status: 201 });
    // Verify: sends when asked, and approves only `verifyApproves`.
    if (url.host === "verify.twilio.com") {
      if (url.pathname.endsWith("/Verifications")) return new Response("{}", { status: 201 });
      return verifyApproves !== null && new URLSearchParams(body).get("Code") === verifyApproves
        ? Response.json({ status: "approved", valid: true })
        : new Response("{}", { status: 404 });
    }
    throw new Error(`network access attempted: ${url}`);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function held(t: TestConvex, { tex }: { tex: boolean }): Promise<Id<"users">> {
  const id = await createUser(t, "kayla@home.example");
  await t.run(async (ctx) => {
    await ctx.db.patch(id, { phone: PHONE, phoneVerificationTime: 1 });
    if (tex) await ctx.db.insert("phoneLinks", { userId: id, phone: PHONE, linkedAt: 1 });
  });
  return id;
}

const start = (t: TestConvex) => t.action(api.functions.phoneSignIn.start, { phone: PHONE });
const texCalls = () => calls.filter((call) => call.url.origin === TEX);
const smsCalls = () => calls.filter((call) => call.url.host === "api.twilio.com");
const texCode = () => (JSON.parse(texCalls().at(-1)!.body) as { code: string }).code;
const smsCode = () => /^(\d{6}) is your Context code/.exec(new URLSearchParams(smsCalls().at(-1)!.body).get("Body") ?? "")![1]!;

async function signIn(t: TestConvex, code: string) {
  const result = await t.action(api.auth.signIn, { provider: "phone-verify", params: { phone: PHONE, code } });
  await drainScheduled(t);
  return result.tokens !== null;
}

describe("a phone that texts Tex", () => {
  test("gets its code from Tex's line, never by SMS, and the code signs in once", async () => {
    const t = setupTest();
    const id = await held(t, { tex: true });
    expect(await start(t)).toEqual({ status: "sent", phone: PHONE });
    expect(smsCalls()).toEqual([]);
    expect(texCalls()).toHaveLength(1);
    const call = texCalls()[0]!;
    expect(call.url.href).toBe(`${TEX}/sign-in-code`);
    expect(call.auth).toBe(`Bearer ${SECRET}`);
    expect(JSON.parse(call.body)).toEqual({ phone: PHONE, code: expect.stringMatching(/^\d{6}$/) });
    // Only its keyed hash is kept.
    expect(JSON.stringify(await t.run((ctx) => ctx.db.query("phoneCodes").collect()))).not.toContain(texCode());
    expect(await signIn(t, texCode())).toBe(true);
    expect(await t.run(async (ctx) => (await ctx.db.query("authSessions").collect()).map((row) => row.userId))).toEqual([id]);
    expect(await signIn(t, texCode())).toBe(false);
  });

  for (const [why, answer] of [
    ["has no chat with that phone", () => Response.json({ status: "no_chat" })],
    ["refuses", () => new Response(null, { status: 401 })],
    ["answers 200 without saying sent", () => Response.json({ ok: true })],
    ["cannot be reached", () => Promise.reject(new TypeError("fetch failed"))],
  ] as const) {
    test(`goes by SMS when Tex's Worker ${why}, and the code Tex was handed signs nobody in`, async () => {
      const t = setupTest();
      await held(t, { tex: true });
      texAnswer = answer;
      expect(await start(t)).toEqual({ status: "sent", phone: PHONE });
      expect(texCalls()).toHaveLength(1);
      expect(smsCalls()).toHaveLength(1);
      const handed = texCode();
      const texted = smsCode();
      if (handed !== texted) expect(await signIn(t, handed)).toBe(false);
      expect(await signIn(t, texted)).toBe(true);
    });
  }

  test("goes by Verify when Tex does not send it and no Messaging Service is set, and Verify's code checks", async () => {
    vi.stubEnv("TWILIO_MESSAGING_SERVICE_SID", "");
    const t = setupTest();
    await held(t, { tex: true });
    texAnswer = () => Response.json({ status: "no_chat" });
    verifyApproves = "246810";
    expect(await start(t)).toEqual({ status: "sent", phone: PHONE });
    expect(calls.some((call) => call.url.host === "verify.twilio.com" && call.url.pathname.endsWith("/Verifications"))).toBe(true);
    // The code Tex was handed is withdrawn, so Verify's own code is the one checked.
    expect(await signIn(t, "246810")).toBe(true);
  });

  test("goes by Tex's line even where no SMS sender is set, as on a preview", async () => {
    for (const name of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_VERIFY_SERVICE_SID", "TWILIO_MESSAGING_SERVICE_SID"]) vi.stubEnv(name, "");
    const t = setupTest();
    await held(t, { tex: true });
    expect(await start(t)).toEqual({ status: "sent", phone: PHONE });
    expect(await signIn(t, texCode())).toBe(true);
  });
});

describe("a phone that does not text Tex", () => {
  test("never reaches Tex's Worker, and gets its code by SMS as before", async () => {
    const t = setupTest();
    await held(t, { tex: false });
    expect(await start(t)).toEqual({ status: "sent", phone: PHONE });
    expect(texCalls()).toEqual([]);
    expect(await signIn(t, smsCode())).toBe(true);
  });

  test("with no Tex origin on the deployment, nothing goes to Tex", async () => {
    vi.stubEnv("TEX_AGENT_ORIGIN", "");
    const t = setupTest();
    await held(t, { tex: true });
    expect(await start(t)).toEqual({ status: "sent", phone: PHONE });
    expect(texCalls()).toEqual([]);
    expect(smsCalls()).toHaveLength(1);
  });
});

describe("the origin and the call", () => {
  test("only a bare https origin is used", () => {
    expect(texAgentOrigin({ TEX_AGENT_ORIGIN: "https://tex-agent.test" })).toBe("https://tex-agent.test");
    expect(texAgentOrigin({ TEX_AGENT_ORIGIN: "https://tex-agent.test/" })).toBe("https://tex-agent.test");
    for (const bad of ["http://tex-agent.test", "https://u:p@tex-agent.test", "https://tex-agent.test/x", "https://tex-agent.test?a=1", "not a url", ""]) {
      expect(texAgentOrigin({ TEX_AGENT_ORIGIN: bad })).toBeNull();
    }
  });

  test("without the Worker's secret nothing is sent", async () => {
    const fetcher = vi.fn();
    expect(await textCodeFromTex(PHONE, "123456", { env: { TEX_AGENT_ORIGIN: TEX }, fetcher })).toBe("failed");
    expect(fetcher).not.toHaveBeenCalled();
  });

  test("the code travels in the body, never the address", async () => {
    let seen = "";
    const fetcher = (async (input: RequestInfo | URL) => {
      seen = String(input);
      return Response.json({ status: "sent" });
    }) as typeof fetch;
    expect(await textCodeFromTex(PHONE, "123456", { env: { TEX_AGENT_ORIGIN: TEX, AGENT_WORKER_SECRET: SECRET }, fetcher })).toBe("sent");
    expect(seen).toBe(`${TEX}/sign-in-code`);
  });
});

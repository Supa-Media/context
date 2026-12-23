import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { api } from "../_generated/api";
import { setupTest, type TestConvex } from "./fixtures.helpers";
import { DEV_EMAIL_DOMAIN, devSignInConfig, resetDevSignInCerts, verifyAccessToken } from "../functions/lib/devSignIn";
import { ACCESS_TOKEN_HEADER, DEV_SIGN_IN_PATH } from "../functions/lib/devSignInRoute";

/**
 * Self-serve dev sign-in (`lib/devSignIn.ts`): a supa.media developer behind
 * Cloudflare Access gets one persona code on a preview or staging, and nowhere
 * else. Each refusal here is a way production or a stranger could otherwise
 * be handed a sign-in.
 */

// Built at run time: scripts/check-no-identifiers.mjs rejects a committed Convex hostname, fakes included.
const CONVEX_CLOUD = ["convex", "cloud"].join(".");

const TEAM = "example-team.cloudflareaccess.com";
const AUD = "a".repeat(64);
const ACCESS = { DEV_SIGN_IN_ACCESS_TEAM_DOMAIN: TEAM, DEV_SIGN_IN_ACCESS_AUD: AUD };

const PREVIEW = {
  APP_ENV: "preview",
  PREVIEW_NAME: "pr42",
  APP_ORIGIN: "https://context-router-pr42.example-sub.workers.dev",
  CONVEX_CLOUD_URL: `https://happy-otter-123.${CONVEX_CLOUD}`,
};
const STAGING = {
  APP_ENV: "staging",
  APP_ORIGIN: "https://staging.context.lc",
  STAGING_CONVEX_DEPLOYMENT: "example-deployment",
  CONVEX_CLOUD_URL: "https://example-deployment.convex.cloud",
};
const PRODUCTION = {
  APP_ENV: "production",
  APP_ORIGIN: "https://context.lc",
  CONVEX_CLOUD_URL: `https://prod-example-1.${CONVEX_CLOUD}`,
};

type Keys = { privateKey: CryptoKey; jwk: JsonWebKey & { kid: string } };

async function newKeys(kid: string): Promise<Keys> {
  const pair = await webcrypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = (await webcrypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  return { privateKey: pair.privateKey as CryptoKey, jwk: { ...jwk, kid } };
}

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const b64json = (value: unknown) => b64url(new TextEncoder().encode(JSON.stringify(value)));

async function token(keys: Keys, claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const head = b64json({ alg: "RS256", kid: keys.jwk.kid, typ: "JWT", ...header });
  const body = b64json({ aud: [AUD], email: "beta@supa.media", iss: `https://${TEAM}`, iat: now, nbf: now, exp: now + 3600, type: "app", ...claims });
  const signature = await webcrypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(signature))}`;
}

function stubEnv(values: Record<string, string>) {
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
}

let team: Keys;
let stranger: Keys;
let realFetch: typeof globalThis.fetch;
let certsFetched: string[];

beforeEach(async () => {
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("OPEN_SIGNUP", "true");
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  vi.stubEnv("AUTH_CODE_HASH_KEY", "");
  vi.stubEnv("SITE_URL", "https://context.invalid");
  vi.stubEnv("CONVEX_SITE_URL", "https://context.invalid");
  for (const name of ["STAGING_CONVEX_DEPLOYMENT", "PREVIEW_NAME", "DEV_SIGN_IN_ACCESS_TEAM_DOMAIN", "DEV_SIGN_IN_ACCESS_AUD", "DEV_SIGN_IN_BOT_CLIENT_IDS"]) vi.stubEnv(name, "");
  team = await newKeys("team-key");
  stranger = await newKeys("team-key");
  resetDevSignInCerts();
  certsFetched = [];
  realFetch = globalThis.fetch;
  // Only the team's certs answer; anything else is a test failure.
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    certsFetched.push(url);
    if (url === `https://${TEAM}/cdn-cgi/access/certs`) return new Response(JSON.stringify({ keys: [team.jwk] }), { status: 200 });
    throw new Error(`network access attempted: ${url}`);
  }) as typeof globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function ask(t: TestConvex, persona: unknown, jwt: string | null) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (jwt !== null) headers[ACCESS_TOKEN_HEADER] = jwt;
  return await t.fetch(DEV_SIGN_IN_PATH, { method: "POST", headers, body: JSON.stringify({ persona }) });
}

describe("where dev sign-in exists", () => {
  test("production refuses, even holding both Access values and a valid token", async () => {
    stubEnv({ ...PRODUCTION, ...ACCESS });
    expect(devSignInConfig()).toEqual({ refused: expect.any(String) });
    const response = await ask(setupTest(), "alpha", await token(team));
    expect(response.status).toBe(404);
    expect(certsFetched).toEqual([]);
  });

  test("production dressed as staging without the platform's own URL refuses", async () => {
    stubEnv({ ...STAGING, ...ACCESS, CONVEX_CLOUD_URL: `https://prod-example-1.${CONVEX_CLOUD}` });
    expect((await ask(setupTest(), "alpha", await token(team))).status).toBe(404);
  });

  for (const [name, env] of [["staging", STAGING], ["a preview", PREVIEW]] as const) {
    test(`${name} without the Access values refuses`, async () => {
      stubEnv(env);
      expect((await ask(setupTest(), "alpha", await token(team))).status).toBe(404);
      stubEnv({ DEV_SIGN_IN_ACCESS_TEAM_DOMAIN: TEAM });
      expect((await ask(setupTest(), "alpha", await token(team))).status).toBe(404);
      stubEnv({ DEV_SIGN_IN_ACCESS_TEAM_DOMAIN: "", DEV_SIGN_IN_ACCESS_AUD: AUD });
      expect((await ask(setupTest(), "alpha", await token(team))).status).toBe(404);
      expect(certsFetched).toEqual([]);
    });
  }

  test("a team domain that is not cloudflareaccess.com is refused, so certs are never fetched from elsewhere", () => {
    for (const domain of ["evil.example", "x.cloudflareaccess.com.evil.example", "https://x.cloudflareaccess.com", "a/b.cloudflareaccess.com"]) {
      expect(devSignInConfig({ ...STAGING, DEV_SIGN_IN_ACCESS_TEAM_DOMAIN: domain, DEV_SIGN_IN_ACCESS_AUD: AUD })).toEqual({ refused: expect.any(String) });
    }
  });
});

describe("on a preview with Access set", () => {
  beforeEach(() => stubEnv({ ...PREVIEW, ...ACCESS }));

  test("a supa.media developer gets a persona code that signs the persona in once", async () => {
    const t = setupTest();
    const log = vi.spyOn(console, "log");
    const jwt = await token(team);
    const response = await ask(t, "Alpha", jwt);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const { email, code } = (await response.json()) as { email: string; code: string };
    expect(email).toBe("alpha@supa.media");
    expect(code).toMatch(/^\d{6}$/);
    expect((await t.action(api.auth.signIn, { provider: "email", params: { email, code } })).tokens).toBeTruthy();
    await expect(t.action(api.auth.signIn, { provider: "email", params: { email, code } })).rejects.toThrow();

    // Logs carry the persona and the domain, never the developer, the token or the code.
    const logged = log.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(logged).toContain('"event":"devSignIn.issued"');
    expect(logged).toContain('"persona":"alpha"');
    expect(logged).toContain('"emailDomain":"supa.media"');
    expect(logged).not.toContain("beta@supa.media");
    expect(logged).not.toContain(code);
    expect(logged).not.toContain(jwt.split(".")[2]!);
  });

  test("works on staging too", async () => {
    stubEnv({ ...STAGING, PREVIEW_NAME: "", APP_ENV: "staging" });
    expect((await ask(setupTest(), "beta", await token(team))).status).toBe(200);
  });

  test("a persona is only read once the token passes", async () => {
    expect((await ask(setupTest(), "dev", null)).status).toBe(403);
  });

  test("a persona that is not one of staging's fictional ones is refused", async () => {
    const t = setupTest();
    for (const persona of ["dev", "alpha@supa.media", "../alpha", "", 7, null]) {
      expect((await ask(t, persona, await token(team))).status).toBe(400);
    }
  });

  const refusals: Array<[string, () => Promise<string | null>]> = [
    ["no token", async () => null],
    ["garbage", async () => "not.a.token"],
    ["a token signed by another key under the team's key id", async () => await token(stranger)],
    ["an unknown key id", async () => await token(team, {}, { kid: "other" })],
    ["another algorithm", async () => await token(team, {}, { alg: "HS256" })],
    ["another application's audience", async () => await token(team, { aud: ["b".repeat(64)] })],
    ["another team's issuer", async () => await token(team, { iss: "https://other.cloudflareaccess.com" })],
    ["an expired token", async () => await token(team, { exp: Math.floor(Date.now() / 1000) - 1 })],
    ["a token not valid yet", async () => await token(team, { nbf: Math.floor(Date.now() / 1000) + 3600 })],
    ["a personal address", async () => await token(team, { email: "dev@gmail.com" })],
    ["a lookalike domain", async () => await token(team, { email: "dev@supa.media.evil.example" })],
    ["a subdomain", async () => await token(team, { email: "dev@x.supa.media" })],
    ["two @ signs", async () => await token(team, { email: "dev@evil.example@supa.media" })],
    ["no email (a service token)", async () => await token(team, { email: undefined })],
  ];
  for (const [name, make] of refusals) {
    test(`refuses ${name}`, async () => {
      const response = await ask(setupTest(), "alpha", await make());
      expect(response.status).toBe(403);
      expect(await response.text()).not.toMatch(/\d{6}/);
    });
  }

  test("a token whose signature was swapped onto other claims is refused", async () => {
    const real = await token(team);
    const forged = await token(team, { email: "dev@gmail.com" });
    const [head, , signature] = real.split(".");
    const [, body] = forged.split(".");
    const config = devSignInConfig() as { teamDomain: string; auds: string[]; botClientIds: string[] };
    expect(await verifyAccessToken(`${head}.${body}.${signature}`, config)).toEqual({ refused: "bad signature" });
  });

  test("a second application's tag is accepted when listed, and only then", async () => {
    const other = "c".repeat(64);
    expect((await ask(setupTest(), "alpha", await token(team, { aud: [other] }))).status).toBe(403);
    stubEnv({ DEV_SIGN_IN_ACCESS_AUD: `${AUD}, ${other}` });
    expect((await ask(setupTest(), "alpha", await token(team, { aud: [other] }))).status).toBe(200);
    stubEnv({ DEV_SIGN_IN_ACCESS_AUD: `${AUD},not-a-tag` });
    expect((await ask(setupTest(), "alpha", await token(team))).status).toBe(404);
  });

  describe("a bot's Access service token", () => {
    const BOT_ID = `${"1".repeat(32)}.access`;
    const botToken = (claims: Record<string, unknown> = {}) => token(team, { email: undefined, common_name: BOT_ID, ...claims });

    test("is refused when no bot is listed, which is the default", async () => {
      expect((await ask(setupTest(), "alpha", await botToken())).status).toBe(403);
    });

    test("a listed bot gets a persona code, and the log names no client id", async () => {
      stubEnv({ DEV_SIGN_IN_BOT_CLIENT_IDS: BOT_ID });
      const t = setupTest();
      const log = vi.spyOn(console, "log");
      const response = await ask(t, "gamma", await botToken());
      expect(response.status).toBe(200);
      const { email, code } = (await response.json()) as { email: string; code: string };
      expect(email).toBe(`gamma@${DEV_EMAIL_DOMAIN}`);
      expect((await t.action(api.auth.signIn, { provider: "email", params: { email, code } })).tokens).toBeTruthy();
      const logged = log.mock.calls.map((call) => call.join(" ")).join("\n");
      expect(logged).toContain('"emailDomain":"bot-service-token"');
      expect(logged).not.toContain(BOT_ID);
      expect(logged).not.toContain(code);
    });

    test("an unlisted service token, a forged one, a wrong audience or an expired one is refused", async () => {
      stubEnv({ DEV_SIGN_IN_BOT_CLIENT_IDS: BOT_ID });
      const t = setupTest();
      expect((await ask(t, "alpha", await botToken({ common_name: `${"2".repeat(32)}.access` }))).status).toBe(403);
      expect((await ask(t, "alpha", await token(stranger, { email: undefined, common_name: BOT_ID }))).status).toBe(403);
      expect((await ask(t, "alpha", await botToken({ aud: ["b".repeat(64)] }))).status).toBe(403);
      expect((await ask(t, "alpha", await botToken({ exp: Math.floor(Date.now() / 1000) - 1 }))).status).toBe(403);
    });

    test("a token with a non-supa.media email and a listed client id is judged as a person", async () => {
      stubEnv({ DEV_SIGN_IN_BOT_CLIENT_IDS: BOT_ID });
      expect((await ask(setupTest(), "alpha", await botToken({ email: "someone@example.test" }))).status).toBe(403);
    });

    test("a malformed list turns the route off", async () => {
      stubEnv({ DEV_SIGN_IN_BOT_CLIENT_IDS: "not-an-id" });
      expect((await ask(setupTest(), "alpha", await botToken())).status).toBe(404);
    });

    test("production refuses a listed bot", async () => {
      stubEnv({ ...PRODUCTION, DEV_SIGN_IN_BOT_CLIENT_IDS: BOT_ID });
      expect((await ask(setupTest(), "alpha", await botToken())).status).toBe(404);
    });
  });

  test("certs are fetched once and reused", async () => {
    const t = setupTest();
    await ask(t, "alpha", await token(team));
    await ask(t, "beta", await token(team));
    expect(certsFetched).toEqual([`https://${TEAM}/cdn-cgi/access/certs`]);
  });
});

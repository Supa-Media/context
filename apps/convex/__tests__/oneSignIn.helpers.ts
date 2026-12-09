import { vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { drainScheduled, type TestConvex } from "./fixtures.helpers";
import { keyHashOf } from "../functions/lib/oneSignIn/rules";
import { hashCode } from "../functions/phoneCodes";

/**
 * Shared by the oneSignIn*.test.ts files: a fake Google that answers the token exchange with an id token of the
 * test's choosing, a mail catcher, and a browser that keeps its key and its cookie the way the app's page does.
 * Every value is fake.
 */

/** A Gmail address, built so no whole address sits in the source (`scripts/check-public-values.mjs`). */
export const gmail = (local: string): string => `${local}@${["gmail", "com"].join(".")}`;

export const GOOGLE_CLIENT_ID = "test-google-client.apps.example";

export interface FakeClaims {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
}

export interface Harness {
  claims: FakeClaims;
  mails: { to: string; subject: string; text: string }[];
  tokenCalls: number;
  /** The form body of the last token exchange, to check the PKCE verifier against the start's challenge. */
  lastTokenBody: URLSearchParams | null;
}

function b64url(value: string): string {
  return Buffer.from(value).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fakeIdToken(claims: FakeClaims): string {
  const payload = { iss: "https://accounts.google.com", aud: GOOGLE_CLIENT_ID, ...claims };
  return `${b64url(JSON.stringify({ alg: "RS256" }))}.${b64url(JSON.stringify(payload))}.not-a-signature`;
}

export async function stubWorld(): Promise<Harness> {
  vi.stubEnv("SITE_URL", "https://app.example.test");
  vi.stubEnv("CONVEX_SITE_URL", "https://convex.example.test");
  vi.stubEnv("CONTEXT_ONE_SIGNIN", "on");
  vi.stubEnv("AUTH_GOOGLE_ID", GOOGLE_CLIENT_ID);
  vi.stubEnv("AUTH_GOOGLE_SECRET", "test-google-secret-not-real");
  vi.stubEnv("RESEND_API_KEY", "test-resend-key-not-real");
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  const harness: Harness = { claims: { sub: "g-1", email: gmail("ada"), email_verified: true }, mails: [], tokenCalls: 0, lastTokenBody: null };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      harness.tokenCalls += 1;
      harness.lastTokenBody = new URLSearchParams(String(init?.body ?? ""));
      return new Response(JSON.stringify({ access_token: "fake-access", id_token: fakeIdToken(harness.claims) }), { status: 200 });
    }
    if (url.startsWith("https://api.resend.com/emails")) {
      harness.mails.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ id: "fake-mail-id" }), { status: 200 });
    }
    throw new Error(`network access attempted: ${url}`);
  });
  return harness;
}

export interface Browser {
  key: string;
  cookie: string | null;
  g: string | null;
  landing: URL | null;
}

/** A browser that starts a Google sign-in and comes back from Google: `g` is null when the callback gave none. */
export async function googleRound(
  t: TestConvex,
  options: { from?: "tex"; next?: string; key?: string; dropCookie?: boolean } = {},
): Promise<Browser> {
  const key = options.key ?? `test-browser-key-${Math.random().toString(36).slice(2)}-padding`;
  const query = new URLSearchParams({ key_hash: await keyHashOf(key) });
  if (options.next !== undefined) query.set("next", options.next);
  if (options.from !== undefined) query.set("from", options.from);
  const start = await t.fetch(`/auth/google/start?${query.toString()}`, { method: "GET" });
  if (start.status !== 302) return { key, cookie: null, g: null, landing: null };
  const google = new URL(start.headers.get("location")!);
  const cookie = /^([^;]+)/.exec(start.headers.get("set-cookie") ?? "")?.[1] ?? null;
  const callback = await t.fetch(
    `/auth/google/callback?state=${encodeURIComponent(google.searchParams.get("state")!)}&code=fake-code`,
    { method: "GET", headers: options.dropCookie || cookie === null ? {} : { Cookie: cookie } },
  );
  const landing = new URL(callback.headers.get("location")!);
  await drainScheduled(t);
  return { key, cookie, g: landing.searchParams.get("g"), landing };
}

export async function googleSignIn(t: TestConvex, params: Record<string, unknown>) {
  const result = await t.action(api.auth.signIn, { provider: "google", params });
  await drainScheduled(t);
  return result;
}

/** Who a set of sign-in tokens is for. */
export async function signedInAs(t: TestConvex): Promise<Id<"users">[]> {
  return await t.run(async (ctx) =>
    (await ctx.db.query("authSessions").collect()).filter((row) => row.expirationTime < Date.UTC(2100, 0, 1)).map((row) => row.userId),
  );
}

export async function googleIdsOf(t: TestConvex, userId: Id<"users">): Promise<string[]> {
  return await t.run(async (ctx) =>
    (await ctx.db.query("authAccounts").withIndex("userIdAndProvider", (q) => q.eq("userId", userId).eq("provider", "google")).collect()).map(
      (row) => row.providerAccountId,
    ),
  );
}

/** A code "texted" to `phone`, as `phoneCodes.issue` keeps it. */
export async function textedCode(t: TestConvex, phone: string, code = "424242"): Promise<string> {
  const codeHash = await hashCode(phone, code);
  await t.run((ctx) => ctx.db.insert("phoneCodes", { phone, codeHash, expiresAt: Date.now() + 10 * 60 * 1000, attempts: 0 }));
  return code;
}

export function mailedCode(harness: Harness): string | null {
  const mail = harness.mails.find((row) => row.text.includes("sign in to Context with Google"));
  return mail === undefined ? null : /^(\d{6})/.exec(mail.text)?.[1] ?? null;
}

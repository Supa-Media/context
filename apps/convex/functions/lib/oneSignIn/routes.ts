import type { HttpRouter } from "convex/server";
import { httpAction } from "../../../_generated/server";
import { internal } from "../../../_generated/api";
import { hashToken } from "../crypto";
import { GOOGLE_AUTHORIZE_ENDPOINT, createPkcePair } from "../googleOAuth";
import { outsideUrl } from "../emulators";
import { newCode } from "../../phoneCodes";
import { hashOneTimeCode } from "../oneTimeCodes";
import { sendAccountMail } from "../accountMail";
import { exchangeSignInCode } from "./googleExchange";
import { GOOGLE_CALLBACK_PATH, GOOGLE_SCOPES, GOOGLE_SIGN_IN_TTL_MS, KEY_HASH_SHAPE, googleOn, randomBase64Url, safeNext } from "./rules";

/**
 * Google's round trip for sign-in step 3 (`functions/oneSignIn.ts`).
 *
 * `GET /auth/google/start?key_hash=…&next=…&from=tex` keeps the attempt (the hashes of the state and of a
 * completion secret) bound to the browser's key hash, and sets a cookie holding the completion secret and the PKCE
 * verifier, so both go to the starting browser alone and neither travels through Google: the browser binding every
 * third-party connect carries (docs/decisions/identity-and-access/grants-and-reach.md, "A third-party OAuth callback
 * carries a secret the browser kept"). The server keeps no verifier, so nothing here opens a sealed value. It sends the
 * browser to Google for `openid email profile` and nothing more. `GET /auth/google/callback` checks state and the
 * cookie's secret (a wrong one spends the attempt), spends the code here, on the server, decides what the result
 * means, and sends the browser to one fixed page of the app,
 * `${SITE_URL}/login/google`, with the row's id, the narrowed `next` and `from`: never an address, a phone or a token.
 * The row's id signs nobody in without the browser's key. Both answer 404 unless CONTEXT_ONE_SIGNIN is "on" and the
 * Google client is set.
 */

const COOKIE = "__Host-context_google_sign_in";

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

function siteOrigin(name: "SITE_URL" | "CONVEX_SITE_URL"): string {
  return (process.env[name] ?? "").replace(/\/+$/, "");
}

/** The one place a Google sign-in lands: a fixed path of the app, with nothing but the row, `next` and `from`. */
function landing(params: { g?: string; next?: string; from?: "tex" }): Response {
  const url = new URL(`${siteOrigin("SITE_URL")}/login/google`);
  if (params.g !== undefined) url.searchParams.set("g", params.g);
  if (params.next !== undefined) url.searchParams.set("next", params.next);
  if (params.from !== undefined) url.searchParams.set("from", params.from);
  return new Response(null, {
    status: 302,
    headers: {
      Location: url.toString(),
      "Set-Cookie": `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/** The cookie's `<completion secret>.<PKCE verifier>`, both base64url, so the dot is never inside either. */
function cookieValue(request: Request): { completionSecret: string; verifier: string } | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== COOKIE) continue;
    const [completionSecret, verifier, extra] = rest.join("=").split(".");
    if (!completionSecret || !verifier || extra !== undefined) return null;
    return { completionSecret, verifier };
  }
  return null;
}

const googleStart = httpAction(async (ctx, request) => {
  if (!googleOn()) return notFound();
  const url = new URL(request.url);
  const keyHash = url.searchParams.get("key_hash") ?? "";
  if (!KEY_HASH_SHAPE.test(keyHash)) return new Response("Bad request", { status: 400 });
  const next = safeNext(url.searchParams.get("next"));
  const from = url.searchParams.get("from") === "tex" ? ("tex" as const) : undefined;
  const state = randomBase64Url();
  const completionSecret = randomBase64Url();
  const { verifier, challenge } = await createPkcePair();
  const parked = await ctx.runMutation(internal.functions.oneSignIn.park, {
    keyHash,
    hashedState: await hashToken(state),
    hashedCompletion: await hashToken(completionSecret),
    ...(next === undefined ? {} : { next }),
    ...(from === undefined ? {} : { from }),
  });
  if (!parked) return new Response("Too many sign-ins right now. Try again shortly.", { status: 429 });
  const google = new URL(outsideUrl(GOOGLE_AUTHORIZE_ENDPOINT));
  google.searchParams.set("client_id", process.env.AUTH_GOOGLE_ID!);
  google.searchParams.set("redirect_uri", `${siteOrigin("CONVEX_SITE_URL")}${GOOGLE_CALLBACK_PATH}`);
  google.searchParams.set("response_type", "code");
  google.searchParams.set("scope", GOOGLE_SCOPES);
  google.searchParams.set("state", state);
  google.searchParams.set("code_challenge", challenge);
  google.searchParams.set("code_challenge_method", "S256");
  google.searchParams.set("prompt", "select_account");
  return new Response(null, {
    status: 302,
    headers: {
      Location: google.toString(),
      "Set-Cookie": `${COOKIE}=${completionSecret}.${verifier}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${GOOGLE_SIGN_IN_TTL_MS / 1000}`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
});

const googleCallback = httpAction(async (ctx, request) => {
  if (!googleOn()) return notFound();
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  const kept = cookieValue(request);
  if (state === null || kept === null) return landing({});
  const hashedState = await hashToken(state);
  const hashedCompletion = await hashToken(kept.completionSecret);
  const attempt = await ctx.runMutation(internal.functions.oneSignIn.open, { hashedState, hashedCompletion });
  if (attempt === null) return landing({});
  const back = { ...(attempt.next === undefined ? {} : { next: attempt.next }), ...(attempt.from === undefined ? {} : { from: attempt.from }) };
  // Google's own refusal (the person said no) comes back with no code.
  if (code === null || code === "") return landing(back);
  let claims;
  try {
    claims = await exchangeSignInCode({
      clientId: process.env.AUTH_GOOGLE_ID!,
      clientSecret: process.env.AUTH_GOOGLE_SECRET!,
      code,
      verifier: kept.verifier,
      redirectUri: `${siteOrigin("CONVEX_SITE_URL")}${GOOGLE_CALLBACK_PATH}`,
    });
  } catch {
    claims = null;
  }
  if (claims === null) {
    console.log(JSON.stringify({ event: "google_sign_in_exchange", ok: false }));
    return landing(back);
  }
  const emailCode = newCode();
  const done = await ctx.runMutation(internal.functions.oneSignIn.complete, {
    hashedState,
    hashedCompletion,
    ...claims,
    emailCodeHash: await hashOneTimeCode("google-sign-in", emailCode),
  });
  if (done === null) return landing(back);
  if (done.mail) {
    await sendAccountMail("google_sign_in_code", {
      to: claims.email,
      subject: `${emailCode} is your Context code`,
      text:
        `${emailCode} is your code to sign in to Context with Google.\n\n` +
        "It expires in fifteen minutes. If you didn't ask for it, ignore this email: nobody signs in without the code.",
    });
  }
  return landing({ g: done.g, ...back });
});

/** Registers both routes on the app's router (`http.ts`). */
export function withOneSignInRoutes(http: HttpRouter): HttpRouter {
  http.route({ path: "/auth/google/start", method: "GET", handler: googleStart });
  http.route({ path: "/auth/google/callback", method: "GET", handler: googleCallback });
  return http;
}


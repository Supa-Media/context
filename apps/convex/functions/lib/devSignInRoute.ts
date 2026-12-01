/**
 * `POST /dev-sign-in/code`: one persona sign-in code for a supa.media developer,
 * on a preview or staging only (`lib/devSignIn.ts` says why and how).
 *
 * The router on a preview or staging forwards a browser's `{ "persona": "alpha" }`
 * with the Cloudflare Access token Access gave it, and nothing else of the
 * browser's. The answer is the code, once, to that browser, which signs in with
 * it through the ordinary `auth:signIn`; the code is never mailed. Everywhere
 * else the route answers 404 and does nothing. Logs name the persona and the
 * developer's email domain, never the address, the token or the code.
 */

import { internal } from "../../_generated/api";
import type { ActionCtx } from "../../_generated/server";
import { json, readJsonBody } from "./gatewayAuth";
import { devSignInConfig, personaEmail, verifyAccessToken } from "./devSignIn";

export const DEV_SIGN_IN_PATH = "/dev-sign-in/code";
export const ACCESS_TOKEN_HEADER = "Cf-Access-Jwt-Assertion";

export async function devSignInCodeHandler(ctx: ActionCtx, request: Request): Promise<Response> {
  const config = devSignInConfig();
  if ("refused" in config) {
    console.log(JSON.stringify({ event: "devSignIn.refused", reason: "deployment" }));
    return json({ error: "not_found" }, 404);
  }
  const body = await readJsonBody(request, 1_000);
  const email = personaEmail(body?.persona);
  if (email === null) return json({ error: "unknown_persona" }, 400);
  const persona = email.split("@")[0]!;

  const verified = await verifyAccessToken(request.headers.get(ACCESS_TOKEN_HEADER), config);
  if ("refused" in verified) {
    console.log(JSON.stringify({ event: "devSignIn.refused", persona, reason: verified.refused }));
    return json({ error: "access_denied" }, 403);
  }

  const issued = await ctx.runMutation(internal.functions.signInCodes.issue, { email });
  console.log(JSON.stringify({ event: "devSignIn.issued", persona, emailDomain: verified.emailDomain }));
  return json({ email: issued.email, code: issued.code, expiresAt: issued.expiresAt });
}

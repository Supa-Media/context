/**
 * Previews and staging only: hand `POST /dev-sign-in/code` to the control
 * plane with the Cloudflare Access token, so a supa.media developer can sign
 * in as a fictional persona without a mailed code
 * (`docs/decisions/identity-and-access/dev-sign-in.md`).
 *
 * Cloudflare Access sits in front of `/dev-sign-in` on these hosts and adds
 * `Cf-Access-Jwt-Assertion` to every request it lets through. The page itself
 * (`/dev-sign-in`) is the web app's; only its code request comes here.
 *
 * `DEV_SIGN_IN` is set to `on` only in the staging and preview environments'
 * wrangler config. Without it, which is production, nothing is forwarded and
 * the path is an ordinary app address. The control plane refuses on
 * production anyway; this is the second lock.
 *
 * Only the Access token and the JSON body go on: no cookie, no Authorization
 * header, nothing else the browser sent.
 */
import { readOrigin } from "./upstream";

export const DEV_SIGN_IN_CODE_PATH = "/dev-sign-in/code";
const ACCESS_HEADER = "Cf-Access-Jwt-Assertion";
const MAX_BODY_BYTES = 1_000;

type DevSignInEnv = { DEV_SIGN_IN?: string; CONVEX_ORIGIN?: string };

const noStore = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export function devSignInResponse(request: Request, url: URL, env: DevSignInEnv): Promise<Response> | null {
  if (env.DEV_SIGN_IN !== "on" || url.pathname !== DEV_SIGN_IN_CODE_PATH) return null;
  return forward(request, env);
}

async function forward(request: Request, env: DevSignInEnv): Promise<Response> {
  if (request.method !== "POST") return noStore({ error: "method_not_allowed" }, 405);
  const origin = readOrigin(env.CONVEX_ORIGIN);
  if (origin === null) return noStore({ error: "CONVEX_ORIGIN is not set" }, 503);
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return noStore({ error: "too_large" }, 413);
  const headers = new Headers({ "Content-Type": "application/json" });
  const token = request.headers.get(ACCESS_HEADER);
  if (token !== null) headers.set(ACCESS_HEADER, token);
  const answer = await fetch(`${origin}${DEV_SIGN_IN_CODE_PATH}`, { method: "POST", headers, body });
  return new Response(answer.body, {
    status: answer.status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

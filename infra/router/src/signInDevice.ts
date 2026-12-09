/**
 * `POST /sign-in/device`: the web app reports which device it just signed in
 * from (sign-in alerts step 2, SUPA-5; `apps/convex/functions/lib/signInDevices.ts`).
 *
 * The device id is the control plane's, minted there, and on the web it lives
 * only in an httpOnly cookie this Worker sets: page script can never read it,
 * and its `Path` is this one address, so the browser sends it nowhere else on
 * context.lc (not to the app, not to `/ingest` analytics). This forwards the
 * cookie's id and the signed-in person's token to Convex's `reportDevice`, and
 * sets back whatever id Convex answers. While the control plane's flag is off
 * it answers none, and nothing is set.
 *
 * Only the `Authorization` header, the id and a coarse label ("Chrome on Mac",
 * from the user agent, never part of the id) go on: no other cookie or
 * header. The answer to the page says only whether it was recorded: the id
 * never reaches script.
 */
import { readOrigin } from "./upstream";

export const SIGN_IN_DEVICE_PATH = "/sign-in/device";
export const DEVICE_COOKIE = "__Secure-context-device";
const NINETY_DAYS_S = 90 * 24 * 60 * 60;
const DEVICE_ID = /^[A-Za-z0-9_-]{43}$/;

type DeviceEnv = { CONVEX_ORIGIN?: string };

const answer = (body: unknown, status: number, cookie?: string) => {
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
  if (cookie !== undefined) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
};

export function signInDeviceResponse(request: Request, url: URL, env: DeviceEnv): Promise<Response> | null {
  if (url.pathname !== SIGN_IN_DEVICE_PATH) return null;
  return report(request, env);
}

/** The Convex client origin (`.convex.cloud`) for the HTTP-actions origin (`.convex.site`). */
export function cloudOrigin(convexOrigin: string | undefined): string | null {
  const site = readOrigin(convexOrigin);
  if (site === null) return null;
  const host = new URL(site).hostname;
  if (!host.endsWith(".convex.site")) return null;
  return `https://${host.replace(/\.convex\.site$/, ".convex.cloud")}`;
}

/** The id in this request's device cookie, when it is well formed. */
export function deviceFromCookie(header: string | null): string | null {
  for (const part of (header ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === DEVICE_COOKIE) {
      const value = rest.join("=");
      return DEVICE_ID.test(value) ? value : null;
    }
  }
  return null;
}

/** "Chrome on Mac": a browser and a system, from a fixed list, or "Browser". Never used for the id. */
export function deviceLabel(userAgent: string | null): string {
  const ua = userAgent ?? "";
  const browser = /Edg\//.test(ua) ? "Edge"
    : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\/|CriOS\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari"
    : "Browser";
  const system = /iPhone/.test(ua) ? "iPhone"
    : /iPad/.test(ua) ? "iPad"
    : /Android/.test(ua) ? "Android"
    : /Mac OS X|Macintosh/.test(ua) ? "Mac"
    : /Windows/.test(ua) ? "Windows"
    : /Linux|CrOS/.test(ua) ? "Linux"
    : null;
  return system === null ? browser : `${browser} on ${system}`;
}

export function deviceCookie(id: string): string {
  return `${DEVICE_COOKIE}=${id}; Path=${SIGN_IN_DEVICE_PATH}; Max-Age=${NINETY_DAYS_S}; HttpOnly; Secure; SameSite=Strict`;
}

async function report(request: Request, env: DeviceEnv): Promise<Response> {
  if (request.method !== "POST") return answer({ error: "method_not_allowed" }, 405);
  const authorization = request.headers.get("Authorization");
  if (authorization === null || !/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(authorization)) return answer({ error: "signed_out" }, 401);
  const origin = cloudOrigin(env.CONVEX_ORIGIN);
  if (origin === null) return answer({ error: "unavailable" }, 503);
  const device = deviceFromCookie(request.headers.get("Cookie"));
  const args = { label: deviceLabel(request.headers.get("User-Agent")), ...(device === null ? {} : { device }) };
  let value: { device?: unknown } | undefined;
  try {
    const reply = await fetch(`${origin}/api/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: authorization },
      body: JSON.stringify({ path: "functions/signInAlerts:reportDevice", args, format: "json" }),
    });
    const body = (await reply.json()) as { status?: string; value?: { device?: unknown } };
    if (!reply.ok || body.status !== "success") return answer({}, 502);
    value = body.value;
  } catch {
    return answer({}, 502);
  }
  const issued = typeof value?.device === "string" && DEVICE_ID.test(value.device) ? value.device : null;
  return answer({ recorded: issued !== null }, 200, issued === null ? undefined : deviceCookie(issued));
}

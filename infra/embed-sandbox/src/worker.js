/**
 * `context-embed`: the free `*.workers.dev` address every live mock in a note
 * runs on, and never `context.lc` (docs/decisions/app-and-console/live-mocks.md).
 *
 * It serves one static shell (`frame.js`) and nothing else: no storage, no
 * binding, no secret, no cookie, no fetch. A mock reaches it by `postMessage`
 * from the app, so this Worker never sees a note, a file or a session.
 *
 * What makes it a sandbox is the headers, and they hold even when somebody
 * frames or opens the shell some other way:
 *
 *  - `sandbox allow-scripts` in the CSP gives the document an opaque origin
 *    wherever it loads, the same as the app's `sandbox` attribute: no cookies,
 *    no storage, no reach into any origin's data, ours or the app's.
 *  - `connect-src 'none'` and `default-src 'none'`: no fetch, XHR, WebSocket,
 *    beacon, webfont or remote image. `img-src data: blob:` for drawn art.
 *  - `form-action 'none'`: a form in a mock cannot post anywhere.
 *  - `frame-ancestors`: only the app's origins (`FRAME_ANCESTORS`) may frame it.
 */

import { shellDocument } from "./frame.js";

export const FRAME_PATH = "/v1/frame";
export const HEALTH_PATH = "/health";

/** One `frame-ancestors` source: an https origin, a `*.` host, or localhost on any port. */
const ANCESTOR = /^(?:https:\/\/(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+|http:\/\/localhost(?::(?:\d{1,5}|\*))?)$/;

/** The configured app origins, each checked against `ANCESTOR`; anything else is dropped, never widened. */
export function ancestors(env) {
  const raw = typeof env?.FRAME_ANCESTORS === "string" ? env.FRAME_ANCESTORS : "";
  return raw.split(/\s+/).filter((origin) => ANCESTOR.test(origin));
}

/** The whole policy, one string, so the test asserts exactly what is sent. */
export function contentSecurityPolicy(allowed) {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    // No ancestors configured is 'none': a shell nobody may frame does nothing.
    `frame-ancestors ${allowed.length ? allowed.join(" ") : "'none'"}`,
    "sandbox allow-scripts",
  ].join("; ");
}

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), clipboard-read=(), display-capture=(), fullscreen=()",
  "Cross-Origin-Resource-Policy": "cross-origin",
};

function plain(status, text) {
  return new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...SECURITY_HEADERS } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === HEALTH_PATH) return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    if (url.pathname !== FRAME_PATH) return plain(404, "not found");
    if (request.method !== "GET" && request.method !== "HEAD") return plain(405, "method not allowed");
    const allowed = ancestors(env);
    return new Response(request.method === "HEAD" ? null : shellDocument(allowed), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": contentSecurityPolicy(allowed),
        // The shell is the same bytes for everyone; a cached copy is only ever this.
        "Cache-Control": "public, max-age=300",
        ...SECURITY_HEADERS,
      },
    });
  },
};


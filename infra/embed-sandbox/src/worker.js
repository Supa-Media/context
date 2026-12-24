/**
 * `context-embed`: the free `*.workers.dev` address every live mock in a note
 * runs on, and never `context.lc` (docs/decisions/app-and-console/live-mocks.md).
 *
 * It serves one static shell (`frame.js`) and the look kit every mock is
 * given (`/kit/`: the app's tokens, fonts and components, `kit.generated.js`),
 * and nothing else: no storage, no binding, no secret, no cookie, no fetch. A
 * mock reaches it by `postMessage` from the app, so this Worker never sees a
 * note, a file or a session.
 *
 * It also serves the scripts-off HTML block's page at `/v1/still` (`still.js`),
 * which shares this address with the mocks and none of what follows.
 *
 * What makes it a sandbox is the headers, and they hold even when somebody
 * frames or opens the shell some other way:
 *
 *  - `sandbox allow-scripts` in the CSP gives the document an opaque origin
 *    wherever it loads, the same as the app's `sandbox` attribute: no cookies,
 *    no storage, no reach into any origin's data, ours or the app's.
 *  - `connect-src 'none'` and `default-src 'none'`: no fetch, XHR, WebSocket,
 *    beacon or remote image. `img-src data: blob:` for drawn art. Scripts,
 *    styles, fonts and the kit's face pictures may also come from this Worker's own origin, named
 *    exactly (a sandboxed document's own origin is opaque, so `'self'` alone
 *    is not relied on): that is the kit, static files that read nothing.
 *  - `form-action 'none'`: a form in a mock cannot post anywhere.
 *  - `frame-ancestors`: only the app's origins (`FRAME_ANCESTORS`) may frame it.
 */

import { KIT_CSS_PATH, KIT_JS_PATH, shellDocument } from "./frame.js";
import { STILL_PATH, stillResponse } from "./still.js";
import { KIT_CSS, KIT_FACES, KIT_FONTS, KIT_JS } from "./kit.generated.js";

export const FRAME_PATH = "/v1/frame";
export const HEALTH_PATH = "/health";
export const KIT_FONT_PREFIX = "/kit/fonts/";
export const KIT_FACE_PREFIX = "/kit/faces/";

/** One `frame-ancestors` source: an https origin, a `*.` host, or localhost on any port. */
const ANCESTOR = /^(?:https:\/\/(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+|http:\/\/localhost(?::(?:\d{1,5}|\*))?)$/;

/** The configured app origins, each checked against `ANCESTOR`; anything else is dropped, never widened. */
export function ancestors(env) {
  const raw = typeof env?.FRAME_ANCESTORS === "string" ? env.FRAME_ANCESTORS : "";
  return raw.split(/\s+/).filter((origin) => ANCESTOR.test(origin));
}

/** This Worker's own origin, for the kit's sources, or none when the request's URL is not an https (or local http) one. */
export function selfOrigin(requestUrl) {
  try {
    const url = new URL(requestUrl);
    const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    return url.protocol === "https:" || local ? url.origin : null;
  } catch {
    return null;
  }
}

/** The whole policy, one string, so the test asserts exactly what is sent. */
export function contentSecurityPolicy(allowed, self = null) {
  const kit = self === null ? "" : ` ${self}`;
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline'${kit}`,
    `style-src 'unsafe-inline'${kit}`,
    `font-src${kit || " 'none'"}`,
    `img-src data: blob:${kit}`,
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

/** The kit's files: the same bytes for everyone, readable from the sandbox's opaque origin (fonts load in CORS mode). */
const KIT_HEADERS = {
  "Cache-Control": "public, max-age=3600",
  "Access-Control-Allow-Origin": "*",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  ...SECURITY_HEADERS,
};

function fileBytes(files, name) {
  const base64 = Object.prototype.hasOwnProperty.call(files, name) ? files[name] : null;
  if (base64 === null) return null;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A kit file for `pathname`, or null when it names none. */
export function kitFile(pathname) {
  if (pathname === KIT_CSS_PATH) return { type: "text/css; charset=utf-8", body: KIT_CSS };
  if (pathname === KIT_JS_PATH) return { type: "text/javascript; charset=utf-8", body: KIT_JS };
  if (pathname.startsWith(KIT_FONT_PREFIX)) {
    const bytes = fileBytes(KIT_FONTS, pathname.slice(KIT_FONT_PREFIX.length));
    if (bytes !== null) return { type: "font/woff2", body: bytes };
  }
  if (pathname.startsWith(KIT_FACE_PREFIX)) {
    const name = pathname.slice(KIT_FACE_PREFIX.length);
    const bytes = fileBytes(KIT_FACES, name);
    if (bytes !== null) return { type: name.endsWith(".png") ? "image/png" : "image/webp", body: bytes };
  }
  return null;
}

function plain(status, text) {
  return new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...SECURITY_HEADERS } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === HEALTH_PATH) return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    // The scripts-off HTML block (`still.js`): a page and a policy of its own.
    if (url.pathname === STILL_PATH) return await stillResponse(request, ancestors(env));
    const kit = url.pathname === FRAME_PATH ? null : kitFile(url.pathname);
    if (url.pathname !== FRAME_PATH && kit === null) return plain(404, "not found");
    if (request.method !== "GET" && request.method !== "HEAD") return plain(405, "method not allowed");
    if (kit !== null) {
      return new Response(request.method === "HEAD" ? null : kit.body, { status: 200, headers: { "Content-Type": kit.type, ...KIT_HEADERS } });
    }
    const allowed = ancestors(env);
    return new Response(request.method === "HEAD" ? null : shellDocument(allowed), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": contentSecurityPolicy(allowed, selfOrigin(request.url)),
        // The shell is the same bytes for everyone; a cached copy is only ever this.
        "Cache-Control": "public, max-age=300",
        ...SECURITY_HEADERS,
      },
    });
  },
};


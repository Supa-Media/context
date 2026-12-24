/**
 * The scripts-off HTML block's page (SUPA-286, decision 3;
 * docs/decisions/app-and-console/html-blocks.md). It is not the live mock's
 * shell (`frame.js`): nothing an author writes ever runs here.
 *
 * Two documents, one inside the other:
 *
 *   app ─ frames ─▶ this page (ours, fixed)  ─ frames ─▶ the author's HTML
 *                   `/v1/still`                          `sandbox=""`
 *
 * A frame with scripts off cannot receive a message, so something has to take
 * the HTML from the app and put it in one. That is this page's whole job: one
 * script of ours, named by its hash in the policy. The author's HTML is only
 * ever the `srcdoc` of a frame whose `sandbox` is empty, which denies scripts,
 * an origin, forms, popups, downloads and moving any other frame.
 *
 * The policy holds on its own as well, because a `srcdoc` document obeys the
 * policy of the page that made it: no inline script or `on*` handler matches
 * the one hash, and `frame-src 'none'` stops the author's frame leaving for
 * another address (a link in it, or a frame inside it).
 */

import { ORIGIN_ALLOWED_SOURCE, PREFIX, PROTOCOL } from "./frame.js";

export const STILL_PATH = "/v1/still";
/** The largest block this page draws. The app draws at most 50 KB of UTF-8, so this is only a ceiling. */
export const MAX_STILL_CHARS = 64 * 1024;

/**
 * What goes ahead of the author's HTML: a light ground, as a drawing made for
 * one keeps its colours in the dark app. The page scrolls inside its frame.
 */
export const STILL_HEAD =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  "<style>html{color-scheme:light;background:#fff}body{margin:0;padding:12px;box-sizing:border-box;font-family:system-ui,-apple-system,sans-serif}</style>";

/** Takes one `still` message from its parent, from an allowed origin and in the schema, and draws it. */
export const STILL_SCRIPT_SOURCE = `function stillScript(allowed, protocol, prefix, maxChars, head) {
  var drawn = false;
  window.addEventListener("message", function (event) {
    if (drawn) return;
    if (event.source !== window.parent) return;
    if (!originAllowed(event.origin, allowed)) return;
    var data = event.data;
    if (data === null || typeof data !== "object" || data.v !== protocol || data.type !== prefix + "still") return;
    if (typeof data.html !== "string" || data.html.length > maxChars) return;
    drawn = true;
    var frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("title", "HTML block");
    frame.setAttribute("srcdoc", head + data.html);
    document.body.appendChild(frame);
  });
  window.parent.postMessage({ v: protocol, type: prefix + "ready" }, "*");
}`;

/** This page's one script, exactly as it is sent, so its hash can be. */
export function stillScript(allowed) {
  // `<` is escaped so no value in the list could close the script element.
  const args = [allowed, PROTOCOL, PREFIX, MAX_STILL_CHARS, STILL_HEAD].map((value) => JSON.stringify(value).replaceAll("<", "\\u003c")).join(",");
  return `${ORIGIN_ALLOWED_SOURCE}\n(${STILL_SCRIPT_SOURCE})(${args});`;
}

export function stillDocument(allowed) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HTML block</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}iframe{display:block;width:100%;height:100%;border:0}</style></head>
<body><script>${stillScript(allowed)}</script></body></html>
`;
}

async function sha256(text) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return btoa(String.fromCharCode(...digest));
}

/** The whole policy, for the page and, inherited, for the author's HTML inside it. */
export async function stillPolicy(allowed) {
  return [
    "default-src 'none'",
    `script-src 'sha256-${await sha256(stillScript(allowed))}'`,
    "style-src 'unsafe-inline'",
    // Art drawn in the block itself. No address, so opening a note tells nobody.
    "img-src data:",
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${allowed.length ? allowed.join(" ") : "'none'"}`,
    // For our one script. Every frame inside is held to this and to its own empty `sandbox`.
    "sandbox allow-scripts",
  ].join("; ");
}

/** The answer at `STILL_PATH`, for the app origins that may frame it. */
export async function stillResponse(request, allowed) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-DNS-Prefetch-Control": "off",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), clipboard-read=(), display-capture=(), fullscreen=()",
    "Cross-Origin-Resource-Policy": "cross-origin",
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("method not allowed", { status: 405, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers } });
  }
  return new Response(request.method === "HEAD" ? null : stillDocument(allowed), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": await stillPolicy(allowed),
      // The same bytes for everyone, and never any of a note's.
      "Cache-Control": "public, max-age=300",
      ...headers,
    },
  });
}

/**
 * `/comments/email?l=<token>`: a comment email's one-tap footer links (projects/doc-collaboration, part 1d),
 * "turn off comment emails" and "mute this thread" (`workspaceStore/commentEmailLinks.js`).
 *
 * - `GET` shows one button and changes nothing, because mail scanners and link previews open every link in an email;
 *   a setting that changed on a GET would be turned off by a scanner, not by the person.
 * - `POST` (that button, or a mail client's one-click unsubscribe, RFC 8058, which posts
 *   `List-Unsubscribe=One-Click` to the same address) makes the change.
 *
 * No session and no workspace selector: the token's signature is the whole authority. It is checked here before any
 * workspace object is reached, so a made-up token wakes nothing, and checked again by the object, which also refuses
 * a token signed for another workspace. The page loads nothing from anywhere and sends no referrer, so the token in
 * its address goes nowhere else.
 */

import { workspaceClient } from "../workspaceStore/api.js";
import { EMAIL_LINK_PATH, readEmailLink } from "../workspaceStore/commentEmailLinks.js";

export { EMAIL_LINK_PATH };

const WORDS = {
  off: { ask: "Turn off comment emails for this workspace?", button: "Turn off", done: "Comment emails are off for this workspace. Turn them back on from the app or ask your agent." },
  mute: { ask: "Mute this comment thread?", button: "Mute", done: "That thread is muted: only a direct mention there reaches you now." },
};

function page(status, body) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Comment emails</title></head><body style="font-family: system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem">${body}</body></html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    },
  });
}

const refused = () => page(400, "<p>This link does not work. Change comment emails from the app instead.</p>");

/** `(request, env)` → the page, or the change made. */
export async function handleCommentEmailLink(request, env) {
  if (request.method !== "GET" && request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  const token = new URL(request.url).searchParams.get("l") ?? "";
  const link = await readEmailLink(typeof env?.GATEWAY_SECRET === "string" ? env.GATEWAY_SECRET : "", token);
  if (link === null) return refused();
  const words = WORDS[link.a];
  if (request.method === "GET") {
    return page(200, `<p>${words.ask}</p><form method="post"><button type="submit">${words.button}</button></form>`);
  }
  let answer = null;
  try {
    answer = await workspaceClient(env, link.w)?.commentLink(token);
  } catch {
    answer = null;
  }
  if (answer?.ok !== true) return answer?.served === false || answer === null ? page(503, "<p>That could not be done just now. Try the link again in a minute.</p>") : refused();
  return page(200, `<p>${words.done}</p>`);
}

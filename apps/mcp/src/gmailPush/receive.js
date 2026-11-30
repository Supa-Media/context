/**
 * `POST /google/push/gmail`: Gmail's change notifications, delivered by Cloud
 * Pub/Sub. A valid, non-repeat push makes one call to Convex that pulls the
 * mailbox owner's Tex check-in forward; the push itself carries no mail, and
 * nothing in it is kept.
 *
 * Refused with a 401 and no work while push is off (`config.js`), and for any
 * delivery whose token does not prove our subscription (`oidc.js`). A valid
 * delivery always gets a 204, quickly: the pull runs after the answer, and a
 * malformed envelope is acknowledged so Pub/Sub does not resend it forever.
 */
import { createControlPlane } from "../controlPlane.js";
import { GMAIL_PUSH_PATH, gmailPushConfig } from "./config.js";
import { verifyPushToken } from "./oidc.js";
import { mailboxFor, mailboxKeyOf } from "./mailbox.js";
import { readBoundedRequestBytes } from "../live/collaborationHttp.js";

export { GMAIL_PUSH_PATH };

/** A push body is a Pub/Sub envelope of a few hundred bytes; anything this size is not one. */
const MAX_BODY_BYTES = 64 * 1024;
const MAX_ADDRESS = 320;

/**
 * One line per push, never the address, the token or the history id. `connection`
 * is the connection id Convex keyed, when there is one.
 */
function logPush(outcome, connection = null) {
  console.log(JSON.stringify({ event: "gmail_push", outcome, connection }));
}

const bearer = (request) => {
  const match = /^Bearer (\S+)$/.exec(request.headers.get("authorization")?.trim() ?? "");
  return match ? match[1] : null;
};

/** The address the envelope names, or null: `message.data` is base64 JSON `{ emailAddress, historyId }`. */
function addressOf(envelope) {
  try {
    const data = envelope?.message?.data;
    if (typeof data !== "string") return null;
    const text = new TextDecoder().decode(Uint8Array.from(atob(data), (char) => char.charCodeAt(0)));
    const emailAddress = JSON.parse(text)?.emailAddress;
    if (typeof emailAddress !== "string" || emailAddress.length > MAX_ADDRESS || !emailAddress.includes("@")) return null;
    return emailAddress;
  } catch {
    return null;
  }
}

export async function handleGmailPush(request, env, ctx, deps = {}) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });

  const config = gmailPushConfig(env);
  if (config === null) {
    logPush("unconfigured");
    return new Response(null, { status: 401 });
  }

  const token = bearer(request);
  const valid = token !== null && (await verifyPushToken(token, {
    audience: config.audience,
    serviceAccount: config.serviceAccount,
    now: deps.now ?? Date.now(),
    fetchImpl: deps.fetchImpl,
  }));
  if (!valid) {
    logPush("refused");
    return new Response(null, { status: 401 });
  }

  const bytes = await readBoundedRequestBytes(request, MAX_BODY_BYTES);
  if (bytes === null) return new Response(null, { status: 413 });

  let envelope = null;
  try {
    envelope = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    envelope = null;
  }
  const address = addressOf(envelope);
  if (address === null) {
    logPush("malformed");
    return new Response(null, { status: 204 });
  }

  const key = await mailboxKeyOf(address);
  const mailbox = deps.mailbox ? deps.mailbox(key) : mailboxFor(env, key);
  let landed;
  try {
    landed = await mailbox.landed(deps.now ?? Date.now());
  } catch {
    // Not acknowledged: Pub/Sub resends the push, and the mailbox is still whole.
    logPush("failed");
    return new Response(null, { status: 500 });
  }
  if (landed.connectionId === null) {
    logPush("unknown_mailbox");
    return new Response(null, { status: 204 });
  }
  if (!landed.pull) {
    logPush("repeat", landed.connectionId);
    return new Response(null, { status: 204 });
  }

  const controlPlane = deps.controlPlane ?? createControlPlane(env);
  const pulled = Promise.resolve()
    .then(() => controlPlane.gmailPushLanded(landed.connectionId, address))
    .catch((error) => console.error(JSON.stringify({ event: "gmail_push_landed_failed", error: String(error?.name ?? "Error").slice(0, 64) })));
  if (ctx?.waitUntil) ctx.waitUntil(pulled);
  logPush("pulled", landed.connectionId);
  return new Response(null, { status: 204 });
}

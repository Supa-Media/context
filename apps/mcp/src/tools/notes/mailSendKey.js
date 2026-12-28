/**
 * `mail.key`: a send's own key, so a retry appends nothing (`projects/mail-send-idempotency/about.md`, SUPA-177,
 * signed off by Steve Jobs 2026-12-08). The sender picks it once per send (Tex passes its tool call's id) and passes
 * the same key when it tries again. The workspace object keeps it (`workspaceStore/mailSendKeys.js`).
 *
 * A send with a key the note already holds answers with the first send's answer and writes nothing. A first send
 * whose answer was lost after its line landed is found by that line, in the note itself. A send with no key behaves
 * exactly as before. Where the note does not live in its workspace object the key cannot be kept, and the send says so.
 */

import { SEND_KEY } from "../../workspaceStore/mailSendKeys.js";

/** The key a send passed: `{key}` (null when none), or `{error}` for one that is not a key. */
export function sendKeyOf(request, joining) {
  if (request.key === undefined || request.key === null) return { key: null };
  if (joining) return { error: "mail.key goes with text, to make a send safe to retry; drop it when joining" };
  if (typeof request.key !== "string" || !SEND_KEY.test(request.key)) {
    return { error: "mail.key is a key you pick once for this send and pass again on its retry: 1 to 200 letters, digits, dots, colons, dashes or underscores, such as your tool call's id" };
  }
  return { key: request.key };
}

/** What a repeat is told: the first send's answer, then that nothing was appended. */
function repeatText(key, at, answer) {
  const said = `mail: already sent with key "${key}" at ${at}; this repeat appended nothing`;
  return answer === null ? `${said} (the first call's answer was lost, but its line is in the note)` : `${answer}\n${said}`;
}

/**
 * Before a send: the answer for a repeat and its line's time, `{repeat, at}`; `{unkept: true}` where the key cannot be kept here; or
 * `{}` to send. `events` are the note's mail as just read, so a first send that died after its line landed, before
 * its answer was kept, is found by that line's time and sender. Any time kept for the key counts, because two sends
 * with one key arriving at once each keep their own `at` (SUPA-490).
 */
export async function priorSend(store, { path, from, key, events }) {
  if (key === null) return {};
  const found = (await store.objectMail?.key?.(path, { sender: from, key })) ?? null;
  if (found === null) return { unkept: true };
  const sent = found.sent;
  if (sent === null || sent === undefined) return {};
  if (typeof sent.answer === "string") return { repeat: repeatText(key, sent.at, sent.answer), at: sent.at };
  const times = Array.isArray(sent.times) && sent.times.length > 0 ? sent.times : [sent.at];
  const landedAt = times.find((at) => events.some((event) => event.kind === "mail" && event.at === at && event.from === from));
  return landedAt === undefined ? {} : { repeat: repeatText(key, landedAt, null), at: landedAt };
}

/**
 * Around a send: before the note is saved, the line's time (`answer` left out, the send pending); after, its answer.
 * Never fails the send it rides on.
 */
export async function keepSend(store, { path, from, key, at, answer }) {
  if (key === null) return;
  // `objectMail.key` never throws: a failure is logged there and answers null.
  await store.objectMail?.key?.(path, { sender: from, key, at, ...(typeof answer === "string" ? { answer } : {}) });
}

/** The line a send whose key could not be kept ends with. */
export const UNKEPT_LINE = "mail: key not kept: this note is not in its workspace object yet, so a repeat of this send may append it again";

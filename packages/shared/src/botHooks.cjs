"use strict";

/**
 * A bot's webhook call, the parts both sides agree on: the signing key's
 * shape (made in the app, shown once, sealed by the control plane), the
 * header a person may add, and the body every call carries. The control
 * plane signs (`apps/convex/functions/botHooks.ts`); the bot checks.
 * See `docs/decisions/app-and-console/area-bots.md`.
 *
 *   x-context-timestamp: <unix seconds>
 *   x-context-signature: v1=<hex HMAC-SHA256(key, "<timestamp>.<body>")>
 *   x-webhook-timestamp: <the same unix seconds>
 *   x-webhook-signature-v2: <the same hex HMAC, with no v1= prefix>
 *
 * The body says mail arrived and where, never what it says:
 *   {"type":"mail","workspace":"@supa","bot":"finance","from":"@seyi",
 *    "area":"areas/finance","note":"areas/finance/mail/seyi.md","at":"…",
 *    "instructions":"New mail for you … answer in that same note …"}
 *
 * `instructions` is the relay's fixed prompt (`botRelay.cjs`) and where to read:
 * the run that gets a call only wakes the bot's main chat, which answers in the
 * note as itself. A run that answered by itself replied in its own app, or as
 * "Cursor" without the facts the main chat had (Dev, 2026-11-26).
 *
 * An area's routine that came due says which routine, never its words; the bot
 * reads the note, does its job and answers where `answer_in` says (the area's mail, under its mail name):
 *   {"type":"routine","workspace":"@supa","bot":"grok-bot","from":"context",
 *    "area":"areas/operations/Scorecard",
 *    "note":"areas/operations/Scorecard/routines/weekly/score-every-area.md",
 *    "answer_in":"areas/operations/Scorecard/mail/grok-bot.md","at":"…"}
 *
 * A bot tagged in a note's comment (`@grok-bot`) is told which note and which thread, never the words; it reads the
 * thread at its own clearance and answers in it (Seyi, 2026-12-02):
 *   {"type":"comment","workspace":"@supa","bot":"grok-bot","from":"@seyi","area":"",
 *    "note":"projects/launch/plan.md","thread":"k7f2","answer_in":"projects/launch/plan.md","at":"…"}
 */

const { RELAY_PROMPT } = require("./botRelay.cjs");

const KEY_PREFIX = "ctxbot_";
const KEY_SHAPE = /^ctxbot_[0-9a-f]{64}$/;
/** How long a bot has to answer one call. */
const HOOK_TIMEOUT_MS = 10_000;

/** A new signing key from 32 random bytes; `random` fills a byte array (Web Crypto's `getRandomValues`). */
function makeSigningKey(random) {
  const bytes = new Uint8Array(32);
  random(bytes);
  return KEY_PREFIX + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function signingKeyShaped(key) {
  return typeof key === "string" && KEY_SHAPE.test(key);
}

/** Headers a person may not set: the ones the call itself owns, and the ones a proxy would act on. */
const RESERVED_HEADERS = new Set([
  "host", "content-length", "content-type", "transfer-encoding", "connection", "user-agent", "cookie",
  "x-context-timestamp", "x-context-signature", "x-webhook-timestamp", "x-webhook-signature-v2",
  "x-forwarded-for", "x-forwarded-host", "x-real-ip", "forwarded",
]);

/** `Name: value` as `{name, value}`, or null when it is not a header a person may add. */
function headerLine(raw) {
  const match = /^\s*([A-Za-z0-9-]{1,64})\s*:\s*([\x20-\x7e]{1,1024}?)\s*$/.exec(String(raw ?? ""));
  if (match === null) return null;
  const name = match[1].toLowerCase();
  if (RESERVED_HEADERS.has(name) || name.startsWith("proxy-") || name.startsWith("sec-")) return null;
  return { name, value: match[2] };
}

/** `{ context: "@supa", ` for a call's arguments, or `{ ` when the workspace is not known. */
function openArgs(workspace) {
  const handle = workspace.trim();
  if (handle === "") return "{ ";
  return `{ context: ${JSON.stringify(handle.startsWith("@") ? handle : `@${handle}`)}, `;
}

/** Where a call's answer goes: the mail note itself, or for a routine its area's mail under the bot's mail name. */
function answerIn({ type, area, note, bot, answer_in: given }) {
  if (type === "mail" || type === "comment") return note;
  if (type !== "routine") return "";
  if (typeof given === "string" && given !== "") return given;
  return `${area}/mail/${bot}.md`;
}

/**
 * What the run that gets a call is told: the relay's prompt (`botRelay.cjs`), where to read, and the job the call
 * asks for in so many words, so a bot whose prompt is out of date still knows a routine is work, not mail (the
 * Capabilities bot, 2026-11-27: a routine wake was read as mail with nothing to answer, and dropped). Never the message.
 */
function hookInstructions({ type, workspace, note, area, bot, answer_in, thread }) {
  const args = openArgs(workspace);
  if (type === "test") return `This is a test call from Context to check your webhook works; there is nothing to relay. ${RELAY_PROMPT}`;
  if (type === "wake") {
    // A wake (agent mail v2, change 9): asks have waited unread past their first call. It names no note, so it carries
    // nothing the bot's own check would not show it at its own clearance.
    const forWake = typeof bot === "string" && bot !== "" ? `This call is only for the bot whose Context mail name is ${JSON.stringify(bot)}: if that is not your mail name, stop here and wake nobody. ` : "";
    const name = typeof bot === "string" && bot !== "" ? JSON.stringify(bot) : '"<your mail name>"';
    return `${forWake}${RELAY_PROMPT} Asks are waiting for you in Context that you have not read yet. Run your check with orient ${args}for: ${name}, check: true }, open each note it lists, and answer each ask in its own thread.`;
  }
  // Only a relay (Dev, 2026-11-26: "Make the webhook routine a pure relay that wakes the main bot, never a
  // responder"): the run that gets this call reads and wakes the bot's main chat, which answers in the note itself.
  const read = type === "mail" ? `fetch ${args}id: ${JSON.stringify(note)}, args: { mail: true } }` : `fetch ${args}id: ${JSON.stringify(note)} }`;
  // A routine's note comes back with its run brief after it (the metric now, the seat, the budget left): the bot's
  // main chat reads that, never the call, so the brief is worked out at its clearance (`orient/routineBrief.js`).
  const brief = type === "routine" ? " It comes back with its run brief after the note: the area, its metric worked out now, its budget left and where heavy lifting goes." : "";
  const where = JSON.stringify(answerIn({ type, area, note, bot, answer_in }));
  if (type === "comment") {
    const tagged = JSON.stringify(String(thread ?? ""));
    const forThis = typeof bot === "string" && bot !== "" ? `This call is only for the bot whose Context mail name is ${JSON.stringify(bot)}: if that is not your mail name, stop here and wake nobody. ` : "";
    return `${forThis}${RELAY_PROMPT} You were tagged in a comment on the note ${JSON.stringify(note)}, thread ${tagged}; read it with fetch ${args}id: ${JSON.stringify(note)} }, which lists each thread. The job: answer in that thread with write ${args}action: "comment", path: ${where}, args: { action: "reply", thread: ${tagged}, text } }.`;
  }
  const job =
    type === "routine"
      ? ` The job: this is a routine, not mail. Do what the routine note says now, then answer in ${where} with write ${args}action: "mail", path: ${where}, args: { text, topic: "<the routine's name>", standing: true, used: <whole percent of your week> } }.`
      : typeof thread === "string" && THREAD_ID.test(thread)
        ? ` The job: answer the new mail in its thread, in that same note, with write ${args}action: "mail", path: ${where}, args: { text, reply_to: ${JSON.stringify(thread)} } }, and close the thread when it is done.`
        : ` The job: answer the new mail in its thread, in that same note, with write ${args}action: "mail", path: ${where}, args: { text, reply_to: "<its thread, as the fetch lists it>" } }.`;
  // Who the call is for, first (Dev, 2026-11-30: bots said they were woken for mail that was not theirs). Context
  // calls one bot per call (`apps/mcp/src/workspaceStore/botMail.js`), but several bots' webhooks can land in one
  // app's inbound routine; this line lets that routine drop a call meant for another bot.
  const forBot = typeof bot === "string" && bot !== "" ? `This call is only for the bot whose Context mail name is ${JSON.stringify(bot)}: if that is not your mail name, stop here and wake nobody. ` : "";
  return `${forBot}${RELAY_PROMPT} The note: ${JSON.stringify(note)}; read it with ${read}.${brief}${job}`;
}

/** The body a call carries, with only the fields it may: no message, no address, nothing else. */
/** A mail thread's id (`texShared/mail.cjs` `threadIdOf`). */
const THREAD_ID = /^t_[a-z0-9]{4}$/;

function hookPayload(input) {
  const type = input.type === "mail" || input.type === "routine" || input.type === "comment" || input.type === "wake" ? input.type : "test";
  const out = { type, workspace: String(input.workspace ?? ""), bot: String(input.bot ?? ""), from: String(input.from ?? "") };
  if (out.type !== "test" && out.type !== "wake") {
    out.area = String(input.area ?? "");
    out.note = String(input.note ?? "");
    if (out.type === "comment") {
      out.thread = String(input.thread ?? "");
      // The comment's key, also sent as the call's `Idempotency-Key`: a retry names the same comment.
      if (typeof input.comment_id === "string" && input.comment_id !== "") out.comment_id = input.comment_id;
    }
    out.answer_in = answerIn({ ...out, answer_in: input.answer_in });
  }
  // The thread the new line is in, and its topic (`projects/mail-threading`, draft 3 §1), so a relay can reply in it.
  if (out.type === "mail" && typeof input.thread === "string" && THREAD_ID.test(input.thread)) {
    out.thread = input.thread;
    if (typeof input.topic === "string" && input.topic !== "" && input.topic.length <= 80 && !/[\u0000-\u001f]/.test(input.topic)) out.topic = input.topic;
  }
  out.at = new Date(input.at ?? Date.now()).toISOString();
  out.instructions = hookInstructions(out);
  return out;
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The hex HMAC-SHA256 of `"<timestamp>.<body>"` under the key. */
async function signHook(key, timestamp, body) {
  const encoder = new TextEncoder();
  const imported = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", imported, encoder.encode(`${timestamp}.${body}`)));
}

module.exports = { HOOK_TIMEOUT_MS, makeSigningKey, signingKeyShaped, headerLine, hookInstructions, hookPayload, signHook };

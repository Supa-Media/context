/**
 * `send_text` (`send · text`): one iMessage or SMS, sent as the person through Messages on their own Mac
 * (`docs/decisions/communications/messages-send.md`).
 *
 * `sendApproved` runs only for a text the person said yes to, word for word, and only the gate in `sendTextGate.js`
 * calls it: the tool's own handler sends nothing. It asks the Mac to send once and never again: after a wait with no
 * answer the text may have gone, and a second ask would text somebody twice. Nothing is kept for a Mac that is offline
 * (Dev, 2026-12-24).
 */

import { askMac } from "../communications/macLink.js";
import { toolError, toolText } from "./results.js";

export const SEND_TEXT_TOOL = "send_text";
export const CHECK_OP = "texts.send_check";
export const SEND_OP = "texts.send";

/** Kept equal to `apps/desktop-tauri/crates/messages-send/src/request.rs`, which checks again. */
export const MAX_TEXT = 2_000;
/** How long an approved text may still be sent: the Mac refuses one it reads later, after a sleep. */
const FRESH_MS = 60_000;
/** Messages can take 90 seconds to answer the first time it opens, then up to 25 to say what became of the text. */
const SEND_WAIT_MS = 120_000;
const CHECK_WAIT_MS = 15_000;

const PHONE = /^\+[1-9][0-9]{6,14}$/;
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
/** What the person could not see when they said yes. A newline is the one control character a text may hold. */
const HIDDEN =
  /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0d\ufeff\uffa0\ufff0-\ufffc\u{e0000}-\u{e0fff}]/u;
/** Emoji and some scripts need one joiner after a character. A run of them could spell something. */
const JOINER_RUN = /(?:^|[\u200c\u200d\ufe0e\ufe0f])[\u200c\u200d\ufe0e\ufe0f]/u;
/** The flags of England, Scotland and Wales, the only use of the invisible tag characters. */
const TAGGED_FLAG = /\u{1f3f4}\u{e0067}\u{e0062}(?:\u{e0065}\u{e006e}\u{e0067}|\u{e0073}\u{e0063}\u{e0074}|\u{e0077}\u{e006c}\u{e0073})\u{e007f}/gu;

/** Whether it holds a character nobody sees. The Mac refuses the same list (`messages-send/src/request.rs`). */
function hides(text) {
  const shown = text.replace(TAGGED_FLAG, "\u{1f3f4}").replace(/\ufe0f\u200d/g, "\u200d");
  return HIDDEN.test(shown) || JOINER_RUN.test(shown);
}

/** The text a call asks for, `{ text: { to, text } }`, or `{ error }` saying what to fix. */
export function readText(args) {
  const given = typeof args?.to === "string" ? args.to.trim() : "";
  // The spaces, dashes and brackets a number is written with are not part of it. Its country is never guessed.
  const to = given.includes("@") ? given.toLowerCase() : given.replace(/[\s().-]/g, "");
  if (!PHONE.test(to) && !(to.length <= 254 && EMAIL.test(to))) {
    return {
      error:
        "to is one person's phone number with its country code, like +15550100100, or the email they use for iMessage. " +
        "Find it with search { texts: true, with: their name } or in their contacts; if you can't, ask the person. Never guess a number.",
    };
  }
  const text = typeof args?.text === "string" ? args.text : "";
  if (hides(text)) {
    return { error: "text holds an invisible or direction-changing character the person could not see. Write it again without it." };
  }
  if (text.trim() === "" || [...text].length > MAX_TEXT) {
    return { error: `text is the message's plain words, 1 to ${MAX_TEXT.toLocaleString("en-US")} characters.` };
  }
  return { text: { to, text } };
}

/** Who it goes to, by the name the Mac's own Contacts give the number, and always the number itself. */
export const recipient = (to, name) => (name ? `${name} (${to})` : to);

/** The text exactly as the person reads it before they say yes. */
export function textCopy({ to, text }, { name, service, mac }) {
  return [`To: ${recipient(to, name)}`, `From: you, as ${service === "SMS" ? "an SMS" : "an iMessage"} from ${mac ?? "your Mac"}`, "", text].join("\n");
}

export const textSummary = (to, name) => `text ${recipient(to, name)} from your Mac`;

/** What each refusal tells the model. In every one of these, nothing was sent. */
export const REFUSED = {
  offline:
    "Not sent: their Mac isn't online, and texts go only through it. Say so plainly. It works while the Mac is awake with the Context app open; nothing is kept to send later, so call this again then.",
  outdated: "Not sent: the Context app on their Mac can't send texts. Updating the app may fix it; say so.",
  off: "Not sent: sending texts isn't turned on. On that Mac, they turn it on in the Context app → Settings → Messages.",
  needs_full_disk_access:
    "Not sent: the Context app needs Full Disk Access on that Mac to see whether a text was delivered. They allow it in the Context app → Settings → Messages.",
  needs_automation:
    "Not sent: macOS isn't letting the Context app control Messages. On that Mac: System Settings → Privacy & Security → Automation → Context → Messages.",
  no_account: "Not sent: Messages on that Mac isn't signed in to an account that can send this.",
  limit: "Not sent: this Mac has reached its limit of 20 texts an hour or 100 a day through Context. Try again later.",
  invalid: "Not sent: the Mac refused the number or the words. Check both.",
  expired: "Not sent: the Mac read this too long after the yes. If its clock is right, call it again and ask once more.",
  changed:
    "Not sent: that number is under another name on their Mac than when they said yes. Call it again, and they'll be asked with the name it has now.",
  unavailable: "Not sent: the Mac couldn't do it just now. Nothing went; it can be asked for again.",
};

/** The one line for a refusal before the person was asked, where nothing can have gone. */
export const refusedText = (answer) =>
  answer?.code === "not_supported" ? REFUSED.outdated : Object.hasOwn(REFUSED, answer?.code ?? "") ? REFUSED[answer.code] : REFUSED.unavailable;

/** The connection's own answers that mean the Mac was never asked (`communications/macLink.js`). */
const NEVER_ASKED = { not_supported: "outdated", not_allowed: "unavailable", busy: "unavailable", bad_ask: "unavailable" };

const UNSURE =
  "Not confirmed: the text may have gone. Don't send it again. Tell the person to look at that conversation in Messages.";

/** What became of an approved text, never more than the Mac could see. */
export function sentText(to, answer) {
  if (answer?.ok === true) {
    if (answer.value === "delivered") return toolText(`Delivered to ${to}, from the person's Mac.`);
    if (answer.value === "sent") return toolText(`Sent to ${to} from the person's Mac. Messages doesn't show it as delivered yet, so say it was sent, not delivered.`);
    return toolError(UNSURE);
  }
  if (answer?.code === "not_delivered") {
    return toolError(`Not delivered: Messages on their Mac tried ${to} and shows it failed. The number may not use iMessage. Tell the person; don't just send it again.`);
  }
  // Only a code that says nothing went is told that way. Any other, a wait that ran out among them, is not known.
  const code = Object.hasOwn(NEVER_ASKED, answer?.code ?? "") ? NEVER_ASKED[answer.code] : (answer?.code ?? "");
  return toolError(Object.hasOwn(REFUSED, code) ? REFUSED[code] : UNSURE);
}

/** Who the number is and whether that Mac can send, asked before the yes and once more just before the send. */
export const checkSend = async (store, to, device) =>
  await askMac(store, { op: CHECK_OP, args: { to }, timeoutMs: CHECK_WAIT_MS, ...(device ? { device } : {}) }).catch(() => null);

/** A name from the Mac on one line: it stands beside the number in what the person approves, so it can't add lines of its own. */
export function nameOf(value) {
  if (typeof value !== "string") return null;
  const name = value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return name === "" ? null : name;
}

/** The handler a call would reach without the gate: it never sends. */
export const toolSendText = () => toolError("Not sent: the person hasn't said yes to this text.");

/**
 * Send the text one approval holds (`record`), from the Mac that was named in it. The approval's own id is the send's
 * id, so one yes is one text whatever repeats it: the Mac runs an id once.
 */
export async function sendApproved(store, record) {
  const read = readText(record.args);
  if (read.error) return toolError(`Not sent: ${read.error}`);
  if (!store?.texts) return toolError("Not sent: this connection may not text as the person.");
  const { name = null, device = null } = record.facts ?? {};
  const checked = await checkSend(store, read.text.to, device);
  if (checked?.ok !== true) return toolError(refusedText(checked));
  if (nameOf(checked.value?.name) !== name) return toolError(REFUSED.changed);
  let answer;
  try {
    answer = await askMac(store, {
      op: SEND_OP,
      args: { id: record.id, ...read.text, until: Date.now() + FRESH_MS },
      timeoutMs: SEND_WAIT_MS,
      ...(device ? { device } : {}),
    });
  } catch {
    answer = null;
  }
  return sentText(read.text.to, answer);
}

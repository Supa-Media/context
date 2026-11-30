/**
 * `send_email` (`send · email`): one email, sent as the person through their
 * own connected Gmail (`docs/decisions/communications/sending-email.md`).
 *
 * This handler only ever runs for an email the person said yes to, word for
 * word: every call is held by the gate in `emailGate.js` first, and only the
 * approved replay reaches here. The control plane then picks the sender off
 * this connection's own token, holds the limits and sends it
 * (`apps/convex/functions/lib/gatewayRoutes/personEmail.ts`). Nothing of the
 * email is written anywhere by this side.
 *
 * `save_email_draft` (`send · email_draft`) saves the same email as a draft
 * in the person's Gmail instead. It reaches nobody until the person sends it
 * from Gmail themselves, so nothing holds it for a yes; the control plane
 * still picks the connection (one that granted `gmail.compose`) and holds the
 * draft limits.
 */

import { toolError, toolText } from "./results.js";
import { AI_ACCESS_STEP } from "./googleAiAccess.js";
import { parseEmailId } from "./emailRead.js";
import { attachedFiles, readAttach } from "./emailAttach.js";
import { EMAIL_TOOL } from "../../../../packages/shared/src/texContract/toolContract.cjs";

export { EMAIL_TOOL };
export const EMAIL_DRAFT_TOOL = "save_email_draft";

/** Kept equal to `apps/convex/functions/lib/personEmail.ts`, which checks again. */
export const MAX_RECIPIENTS = 10;
export const MAX_SUBJECT = 200;
export const MAX_BODY = 20_000;

const ADDRESS = /^[A-Za-z0-9.!#$%&\x27*+/=?^_\x60{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const BODY_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
const SUBJECT_CONTROL = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

function addresses(value, field) {
  if (value === undefined) return { list: [] };
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list)) return { error: `${field} is a list of email addresses: pass it as an array, like ["jo@example.com"].` };
  const out = [];
  for (const item of list) {
    const address = typeof item === "string" ? item.trim() : "";
    if (address.length > 254 || !ADDRESS.test(address)) {
      return { error: `${field} has something that is not one plain email address. Pass each as its own item, the address alone, like jo@example.com, with no name.` };
    }
    out.push(address.toLowerCase());
  }
  return { list: out };
}

/*
  Words that say the email carries something on with it: "attached",
  "enclosed", "I'm passing it on", "here's the receipt", a "Fwd:" subject.
  On 2026-10-22 Tex saved the owner a draft to a colleague saying "Google sent
  that receipt only to my Public Worship inbox, so I'm passing it on to you",
  with nothing forwarded, and the owner found the draft with no receipt in it.
  An email can carry another only as a forward (`forward`), so such words
  without one are refused, for a draft as for a send, the way Gmail asks
  about a forgotten attachment. An ask for something ("can you send me the
  attachment?") is none of these.
*/
const PASSES_ON = [
  /\b(?:I(?:'ve| have)?|I'm|I am|we(?:'ve| have)?)\s+(?:just\s+)?(?:attach(?:ed|ing)|enclos(?:ed|ing)|forwarding)\b/i,
  /\b(?:please\s+)?(?:find|see)\s+(?:it\s+)?(?:attached|enclosed|below)\b/i,
  /\b(?:is|are|it's|they're)\s+(?:attached|enclosed)\b/i,
  /\battached\s+(?:is|are|here|below|to this)\b/i,
  /\b(?:receipts?|invoices?|pdfs?|files?|statements?|documents?|copy|copies)\s+(?:is\s+|are\s+)?(?:attached|enclosed)\b/i,
  /\bpassing\s+(?:it|this|that|them|these|those)\s+(?:on|along)\b/i,
  /\bhere(?:'s| is| are)\s+(?:the|a|your|her|his|their|that|my)\s+(?:\w+\s+){0,3}(?:receipts?|invoices?|pdfs?|files?|statements?|documents?|copy|copies|attachments?|confirmations?)\b/i,
  /\b(?:receipts?|invoices?|pdfs?|files?|statements?|documents?|attachments?|email)\s+(?:is\s+|are\s+)?below\b/i,
];
const FORWARD_SUBJECT = /^\s*(?:fwd?|fw)\s*:/i;

export const PASSES_ON_ERROR =
  "the email says it passes something on (attached, forwarded, here's the receipt), but nothing goes with it. " +
  "An email carries another only as a forward: find that email with an email search (by sender with from:, an amount, a date range, or fewer words) " +
  "and pass its id as forward, so it goes below your words with its attachments. A file on a website (an invoice, a statement) goes as attach: " +
  "download it with a browse download step and pass the download: id it gives. Don't ask the person to forward, find or download it. " +
  "Take the line out only if nothing is meant to go with this email.";

/** Whether an email's words say it carries something on with it. */
export function passesSomethingOn(subject, body) {
  if (FORWARD_SUBJECT.test(String(subject ?? ""))) return true;
  const said = String(body ?? "").replace(/[\u2018\u2019]/g, "'");
  return PASSES_ON.some((pattern) => pattern.test(said));
}

/** A subject that says the email answers another: "Re:", as Gmail and Outlook write it, in any case. */
const REPLY_SUBJECT = /^\s*re\s*:/i;
export const REPLY_NEEDS_ID =
  "Not sent: the subject starts with Re:, so this answers an email, but in_reply_to is missing and it would start a new thread. " +
  "Find the email it answers with an email search (search with args { email: true }), then call again with in_reply_to set to that email's id. Don't ask the person for it.";

/** An inbox note's anchor for one message (`packages/communications/src/anchors.js`), alone or after the note's path. */
const NOTE_ANCHOR = /(?:^|#)msg-[0-9a-f]{16}$/;
/**
 * A Gmail message id written alone, as Gmail writes them (hex, "1a205a21935afbd5"). Narrower than what may follow the
 * slash of a whole id, so a word passed by mistake ("Thursday") is refused now, not after the person's yes.
 */
const BARE_ID = /^[0-9a-f]{12,24}$/i;
/** `<address>/<id>` with no `email:` before it. */
const ADDRESS_AND_ID = /^([^\s@/]{1,64}@[^\s@/]{1,190})\/([A-Za-z0-9_-]{1,64})$/;

/**
 * The email an `in_reply_to` or `forward` names: `{ address, messageId }`, or `{ error }` saying what to pass.
 *
 * Every form that names exactly one message is taken, written as the `email:<address>/<id>` it means, the mailbox
 * coming from the id itself or, for a message id written alone, from `from`; with neither, `address` is null and the
 * control plane takes it only when the person has one Gmail that can send (`personEmail.ts`), never one of two. This
 * is not a repair of what the person sees: the id is not shown to them, the copy they say yes to is the same email
 * either way, and the control plane still reads that message in that mailbox, so a wrong id stays refused
 * (`reply_not_found`). The Kansi reply (2026-11-22): Tex passed "1a205a21935afbd5" with the sender beside it, was
 * told only "not an email id", and gave up.
 *
 * An inbox note's `msg-<hex>` anchor is not taken: it is a hash of the message's id (`anchors.js`), which notes never
 * hold, so it names a message only to someone who can read the mailbox and hash every id in it.
 */
export function namedEmail(field, given, from = null) {
  const id = typeof given === "string" ? given.trim() : "";
  const whole = parseEmailId(id);
  if (whole !== null) return whole;
  const split = ADDRESS_AND_ID.exec(id.startsWith("email:") ? id.slice("email:".length) : id);
  if (split !== null) {
    const named = parseEmailId(`email:${split[1]}/${split[2]}`);
    if (named !== null) return named;
  }
  const what = field === "forward" ? "the email to pass on" : "the email this answers";
  if (NOTE_ANCHOR.test(id)) {
    return {
      error:
        `${field} is a message's anchor in their synced mail notes, not its email id. Search their email for ${what} ` +
        "(search with args { email: true }, by its sender with from: and a word of its subject), then pass the email:<address>/<id> id it gives.",
    };
  }
  const bare = id.startsWith("email:") ? id.slice("email:".length) : id;
  if (BARE_ID.test(bare)) return { address: typeof from === "string" && from !== "" ? from : null, messageId: bare };
  return { error: `${field} is not an email id. Pass the email:<address>/<id> id an email search gave for ${what}, exactly as it gave it.` };
}

/**
 * The email a call asks for, `{ email }` with addresses lowercased, or
 * `{ error }` saying what to fix. Never repaired: what is sent is exactly what
 * the person was shown.
 */
export function readEmail(args) {
  const to = addresses(args?.to, "to");
  const from = addresses(args?.from, "from");
  const cc = addresses(args?.cc, "cc");
  for (const part of [from, to, cc]) if (part.error) return { error: part.error };
  if (from.list.length > 1) return { error: "from takes one address. Pick one of the person's own connected Gmail addresses or one of their send-as addresses, or leave from out." };
  if (to.list.length === 0) return { error: "to is empty. Add at least one address; if you don't know it, search their mail or notes for it, or ask the person." };
  const all = [...to.list, ...cc.list];
  if (all.length > MAX_RECIPIENTS) return { error: `One email goes to at most ${MAX_RECIPIENTS} addresses, to and cc together. Drop some, or split it into separate emails.` };
  if (new Set(all).size !== all.length) return { error: "An address is listed twice. Remove the repeat, across to and cc, and send again." };
  const subject = typeof args?.subject === "string" ? args.subject : "";
  const body = typeof args?.body === "string" ? args.body : "";
  if (subject.trim() === "" || subject.length > MAX_SUBJECT || SUBJECT_CONTROL.test(subject)) {
    return { error: `subject is one line of 1 to ${MAX_SUBJECT} characters. Write a shorter one-line subject.` };
  }
  if (body.trim() === "" || body.length > MAX_BODY || BODY_CONTROL.test(body)) {
    return { error: `body is the email's plain text, 1 to ${MAX_BODY.toLocaleString("en-US")} characters. Write a body, or shorten it.` };
  }
  // A reply names the email it answers, as an email search gave it, and goes from that email's mailbox.
  let reply = null;
  if (args?.in_reply_to !== undefined) {
    reply = namedEmail("in_reply_to", args.in_reply_to, from.list[0]);
    if (reply.error) return { error: reply.error };
  }
  // A forward names the email it passes on, the same way, and goes from that email's mailbox too.
  let forward = null;
  if (args?.forward !== undefined) {
    forward = namedEmail("forward", args.forward, from.list[0]);
    if (forward.error) return { error: forward.error };
    if (reply !== null) return { error: "An email either answers one (in_reply_to) or forwards one (forward), not both. Drop one of them." };
  }
  /*
    A "Re:" email names the email it answers (Dev2, 2026-11-05). Tex sent
    "Re: Plan recommended, …" to Jo with no in_reply_to: the turn that sent it
    came from a 👍 and never held the email's id, so it went as a new email
    beside her thread instead of inside it. Refused in band, so Tex finds the
    email with an email search and calls again with its id; nothing is guessed.
  */
  if (reply === null && forward === null && REPLY_SUBJECT.test(subject)) return { error: REPLY_NEEDS_ID };
  // Files downloaded in the browser, by id (`emailAttach.js`).
  const attach = readAttach(args?.attach);
  if (attach.error) return { error: attach.error };
  if (forward === null && attach.list.length === 0 && passesSomethingOn(subject, body)) return { error: PASSES_ON_ERROR };
  /*
    A reply or forward goes through the mailbox its email is in. A from other than that mailbox is one of its "Send mail
    as" addresses (Dev2, 2026-11-26: seyi@… answering as reception@…), which the control plane checks against the
    list Gmail keeps for it (`apps/convex/functions/lib/gmailSendAs.ts`) and refuses as not_their_address otherwise.
  */
  // A message id written alone with no from: the mailbox is the person's only one, which the control plane says.
  const held = reply ? reply.address : forward ? forward.address : null;
  const sender = from.list[0] ?? held;
  const mailbox = held !== null && sender !== held ? held : null;
  return {
    email: {
      ...(sender ? { from: sender } : {}),
      ...(mailbox ? { mailbox } : {}),
      to: to.list,
      cc: cc.list,
      // A reply's subject opens with "Re:", as Gmail and Outlook write it, so the copy the person reads says it answers
      // an email without a line of ours under the headers (2026-11-28: "(A reply inside the existing email thread.)"
      // was texted in ten previews, a sentence the code wrote).
      subject: reply !== null && !REPLY_SUBJECT.test(subject) ? `Re: ${subject}` : subject,
      body,
      ...(reply ? { replyTo: reply.messageId } : {}),
      ...(forward ? { forward: forward.messageId } : {}),
      ...(attach.list.length > 0 ? { attach: attach.list } : {}),
    },
  };
}

/**
 * The email exactly as the person reads it before they say yes: its headers and body, never a sentence of ours (a
 * reply shows as one by its "Re:" subject, `readEmail`). A forward
 * also says what goes below their words: the forwarded email (`forwarded`,
 * read by `emailGate.js`) and each attachment by name.
 */
export function emailCopy(email, forwarded = null, attached = []) {
  return [
    ...(email.from ? [`From: ${email.from}`] : []),
    `To: ${email.to.join(", ")}`,
    ...(email.cc.length > 0 ? [`Cc: ${email.cc.join(", ")}`] : []),
    `Subject: ${email.subject}`,
    "",
    email.body,
    ...(email.forward ? ["", forwardedLine(forwarded)] : []),
    ...(attached.length > 0 ? ["", `(Attached: ${attached.map((name) => String(name).replace(/\s+/g, " ").trim().slice(0, 80)).join(", ")}.)`] : []),
  ].join("\n");
}

/**
 * The email as the control plane takes it: the `attach` ids read into the
 * files themselves (`emailAttach.js`), `{ email }` or `{ error }`.
 */
async function withFiles(store, email) {
  const { attach, ...plain } = email;
  if (!attach || attach.length === 0) return { email: plain };
  const read = await attachedFiles(store, attach);
  return read.files ? { email: { ...plain, files: read.files } } : { error: read.error };
}

function forwardedLine(forwarded) {
  const subject = String(forwarded?.subject ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const sender = String(forwarded?.from ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const names = (Array.isArray(forwarded?.attachments) ? forwarded.attachments : [])
    .map((file) => String(file?.filename ?? "").replace(/\s+/g, " ").trim().slice(0, 80))
    .filter(Boolean);
  const files = names.length === 0 ? "it has no attachments" : `with ${names.length === 1 ? "its attachment" : "its attachments"} ${names.join(", ")}`;
  return `(Below this goes the forwarded email${sender ? ` from ${sender}` : ""}${subject ? `, "${subject}"` : ""}, ${files}.)`;
}

/** One line for the approvals list and the "Done, I …" reply (`agent/doneLine.js`). */
export function emailSummary(email) {
  const others = email.to.length + email.cc.length - 1;
  const who = others > 0 ? `${email.to[0]} and ${others} more` : email.to[0];
  return `send an email to ${who}, "${email.subject.slice(0, 120)}"`;
}

/**
 * What Gmail says it holds of the files sent with an email, in words for the
 * model (a review of a chat, 2026-10-27: a draft "with the screenshot
 * attached" held the wrong one, then an empty file). Only Gmail's own answer
 * lets it say "attached"; one that shows fewer files, or an empty one, says
 * so plainly and points at trying again rather than at the person.
 */
export function attachedWords(files, attached, { draft }) {
  if (!Array.isArray(files) || files.length === 0) return "";
  const names = files.map((file) => file.filename).join(", ");
  if (!Array.isArray(attached)) return ` Attached as sent: ${names} (Gmail did not say back what it holds; say they were attached, not checked).`;
  const held = attached.filter((file) => file.size > 0);
  const shown = held.map((file) => `${file.filename} (${Math.max(1, Math.round(file.size / 1024))} KB)`).join(", ");
  if (held.length >= files.length) return ` Gmail shows it holds ${shown}: checked, so you may say ${files.length === 1 ? "it is" : "they are"} attached.`;
  return (
    ` But Gmail shows ${held.length === 0 ? "no file" : `only ${shown}`} on it, not ${names}: never say ${files.length === 1 ? "it is" : "they are"} attached. ` +
    (draft
      ? "Save the draft again with the same attach (say the earlier one is missing the file), and never hand them the file to attach."
      : "Tell them the email went without it, and send the file in a second email to the same people once they say yes; never hand them the file to attach.")
  );
}

/**
 * A refusal with its verb in front: `Not sent: ...`, or `Not saved: ...`. An
 * error that already opens with one of those (REPLY_NEEDS_ID does) has it
 * swapped for the caller's, so the verb is said once and is the right one: a
 * draft is "Not saved", never "Not sent".
 */
export function refusalText(prefix, error) {
  return `${prefix} ${String(error).replace(/^Not (?:sent|saved):\s*/, "")}`;
}

/** What each refusal from the control plane tells the model. */
export const REFUSED = {
  invalid: "Not sent: the email was not valid.",
  not_allowed: "Not sent: this connection cannot send email as the person.",
  ai_access_needed: `Not sent: AI access isn't allowed yet for their Gmail, so you can't send from it. ${AI_ACCESS_STEP} Send it once they say it's done.`,
  no_sender:
    "Not sent: no Gmail of theirs lets Context send yet; one connected before Context asked to send can only be read, so never say it " +
    "isn't connected. Send them the link from manage connect_google (kind gmail) in one line, saying one reconnect lets you send it, " +
    "and send the email once they say it's done; never hand them the email to send themselves.",
  hourly_limit: "Not sent: the person has sent 20 emails through Context this hour. Try again later.",
  daily_limit: "Not sent: the person has sent 100 emails through Context today. Try again tomorrow.",
  recipient_limit: "Not sent: the person has already emailed one of these addresses 10 times today through Context.",
  not_configured: "Not sent: this Context deployment does not send email.",
  reply_not_found: "Not sent: Gmail no longer has the email this replies to, or it has no thread to reply in. Search for it again.",
  forward_not_found: "Not sent: Gmail no longer has the email to forward, or one of its attachments. Search for it again.",
  too_large: "Not sent: the email is too big to send (over 20 MB of attachments, or more than 20 files).",
  not_their_address:
    "Not sent: the from address is none of their connected Gmails, nor a Send mail as address Gmail lists for one, so Gmail would send it from another. Use one of their mailboxes or its send-as addresses, or leave from out.",
  reconnect_required:
    "Not sent: the Gmail it would go from needs reconnecting, because Google stopped honouring its sign-in. Tell the person; they reconnect it with manage connect_google.",
  unavailable: "Not sent: Gmail did not take the email just now. Nothing was sent; it can be asked for again.",
};

/**
 * Several of their Gmails can send and the email named none (`choose_sender`): the control plane never picks the
 * oldest by itself, because the person's yes is to a copy that names its sender (2026-11-19: an approved send went from
 * a stale second Gmail and never reached the connected one's Sent). It picks only the one that is their own sign-in
 * address (`personEmail.ts`), so this answer means none, or two, could be it. It lists every address that can, so the
 * call again is one call. `prefix` is "Not sent:" or "Not saved:".
 */
export function chooseSenderText(prefix, senders, verb = "send") {
  const list = Array.isArray(senders) && senders.length > 0 ? ` (${senders.join(", ")})` : "";
  return (
    `${prefix} more than one of their Gmails can ${verb}${list}, and this email names none. Call it again with from set to ` +
    `${list === "" ? "the one it goes from" : "one of those"}: the mailbox the email it answers or the draft is in, or the one they named or have been using. ` +
    "If nothing says which, ask them in one short line."
  );
}

/** A control plane refusal of a send, in the model's words. */
export function sendRefusedText(answer) {
  if (answer?.refused === "choose_sender") return chooseSenderText("Not sent:", answer.senders);
  return REFUSED[answer?.refused] ?? REFUSED.unavailable;
}

export async function toolSendEmail(store, args) {
  const read = readEmail(args);
  if (read.error) return toolError(refusalText("Not sent:", read.error));
  if (typeof store?.email?.send !== "function") return toolError(REFUSED.not_configured);
  const ready = await withFiles(store, read.email);
  if (ready.error) return toolError(`${refusalText("Not sent:", ready.error)}.`);
  let answer;
  try {
    answer = await store.email.send(ready.email);
  } catch {
    return toolError(REFUSED.unavailable);
  }
  if (answer?.ok === true) {
    return toolText(`Sent from ${answer.from} to ${[...read.email.to, ...read.email.cc].join(", ")}.${attachedWords(ready.email.files, answer.attached, { draft: false })}`);
  }
  return toolError(sendRefusedText(answer));
}

/** What each refusal of a draft tells the model. */
export const DRAFT_REFUSED = {
  invalid: "Not saved: the draft was not valid.",
  not_allowed: "Not saved: this connection cannot save drafts in the person's Gmail.",
  ai_access_needed: `Not saved: AI access isn't allowed yet for their Gmail, so you can't save drafts in it. ${AI_ACCESS_STEP} Save it once they say it's done.`,
  no_sender:
    "Not saved: no Gmail of theirs lets Context save drafts yet; one connected before Context asked can only be read, so never say it " +
    "isn't connected. Send them the link from manage connect_google (kind gmail) in one line, saying one reconnect lets you save it, " +
    "and save it once they say it's done.",
  hourly_limit: "Not saved: 30 drafts were saved through Context this hour. Give them this one to copy instead.",
  daily_limit: "Not saved: 200 drafts were saved through Context today. Give them this one to copy instead.",
  not_configured: "Not saved: this Context deployment does not save drafts.",
  reply_not_found: "Not saved: Gmail no longer has the email this replies to. Search for it again.",
  forward_not_found: "Not saved: Gmail no longer has the email to forward, or one of its attachments. Search for it again.",
  too_large: "Not saved: the email is too big (over 20 MB of attachments, or more than 20 files).",
  not_their_address:
    "Not saved: the from address is none of their connected Gmails, nor a Send mail as address Gmail lists for one. Use one of their mailboxes or its send-as addresses, or leave from out.",
  reconnect_required:
    "Not saved: that Gmail needs reconnecting, because Google stopped honouring its sign-in. Tell the person; they reconnect it with manage connect_google.",
  unavailable: "Not saved: Gmail did not take the draft just now. It can be tried again.",
};

export async function toolSaveEmailDraft(store, args) {
  const read = readEmail(args);
  if (read.error) return toolError(refusalText("Not saved:", read.error));
  if (typeof store?.email?.draft !== "function") return toolError(DRAFT_REFUSED.not_configured);
  const ready = await withFiles(store, read.email);
  if (ready.error) return toolError(`${refusalText("Not saved:", ready.error)}.`);
  let answer;
  try {
    answer = await store.email.draft(ready.email);
  } catch {
    return toolError(DRAFT_REFUSED.unavailable);
  }
  if (answer?.ok === true) {
    return toolText(
      `Saved as a draft in ${answer.mailbox ?? answer.from}'s Gmail${answer.mailbox && answer.mailbox !== answer.from ? `, from ${answer.from}` : ""}, to ${[...read.email.to, ...read.email.cc].join(", ")}. Nothing was sent; they send it from Gmail when they are ready.` +
        attachedWords(ready.email.files, answer.attached, { draft: true }),
    );
  }
  if (answer?.refused === "choose_sender") return toolError(chooseSenderText("Not saved:", answer.senders, "save drafts"));
  return toolError(DRAFT_REFUSED[answer?.refused] ?? DRAFT_REFUSED.unavailable);
}

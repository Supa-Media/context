/**
 * TEX LOOK-AHEAD: THE TYPED NEW-MAIL SIGNAL (Steve Jobs's brief `projects/backlog/tex-look-ahead/brief.md` in @supa,
 * approved by Seyi 2026-12-09; Tex Worker's Lab draft vmxgk9v4ohg53 step `mailArrived`).
 *
 * When a Gmail pass copies a new message into a person's personal workspace, and the flag `tex.mail-arrived` is on
 * for them and they text Tex, Context sends Tex's Worker one `mailArrived` job signal per message
 * (`apps/convex/functions/lib/texMailArrived.ts`). The signal carries typed facts only, never a body, a subject or an
 * address, so Tex's `mailArrived` step can route read, sent and muted mail to `mailSkip` before any model runs, and
 * hand the rest to `lookAhead`, which reads the message itself under the person's own grant:
 *
 *   messageId          Gmail's id for the message, for Tex to read it through Context's mail tools.
 *   threadId           Gmail's thread id.
 *   internalDate       when Gmail received it, epoch milliseconds (Gmail's `internalDate`).
 *   read               Gmail no longer marks it UNREAD when the pass fetched it.
 *   fromSelf           the person sent it: Gmail labels it SENT, or its From is the mailbox's own address.
 *   startedByPerson    the thread's first message was sent by the person (SENT on Gmail's oldest message in the
 *                      thread); null when Context did not look (read or own mail, or the look failed).
 *   senderLastReplyAt  epoch milliseconds of the person's latest sent mail to this sender within
 *                      `SENDER_REPLY_WINDOW_DAYS`, from that sent message's Date header; null when there is none in
 *                      the window or Context did not look.
 *
 * Built by Context's side and read by Tex's side from this one file, so the two never drift.
 */

/** The job signal's name on `POST /jobs/signal`. */
const MAIL_ARRIVED_SIGNAL = "mailArrived";

/** The feature flag that turns the signal on, per person (`texShared/flags.cjs`). */
const MAIL_ARRIVED_FLAG = "tex.mail-arrived";

/** The most messages one Gmail pass signals; the rest of a burst waits for the check-in. */
const MAIL_ARRIVED_PER_PASS = 10;

/** How far back the sender's last reply is looked for, in days (the brief's case 2: "replied to in the last 30 days"). */
const SENDER_REPLY_WINDOW_DAYS = 30;

const FIELDS = Object.freeze(["messageId", "threadId", "internalDate", "read", "fromSelf", "startedByPerson", "senderLastReplyAt"]);

function isId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function isTime(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** Whether `value` is exactly one signal's `mail` facts: every field, of its type, and nothing else. */
function isMailArrived(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== FIELDS.length || !keys.every((key) => FIELDS.includes(key))) return false;
  return (
    isId(value.messageId) &&
    isId(value.threadId) &&
    isTime(value.internalDate) &&
    typeof value.read === "boolean" &&
    typeof value.fromSelf === "boolean" &&
    (value.startedByPerson === null || typeof value.startedByPerson === "boolean") &&
    (value.senderLastReplyAt === null || isTime(value.senderLastReplyAt))
  );
}

/** The bare address in a From header (`"Ada" <ada@example.com>` → `ada@example.com`), lower case, or "". */
function senderAddress(from) {
  const text = String(from ?? "").trim();
  const angled = /<([^<>\s]+@[^<>\s]+)>/.exec(text);
  const bare = angled ? angled[1] : /^[^\s<>",]+@[^\s<>",]+$/.test(text) ? text : "";
  return bare.toLowerCase();
}

function headerOf(message, name) {
  const headers = Array.isArray(message?.payload?.headers) ? message.payload.headers : [];
  const found = headers.find((header) => String(header?.name ?? "").toLowerCase() === name.toLowerCase());
  return found ? String(found.value ?? "") : "";
}

/**
 * What a Gmail message resource (`messages.get`) says before any further look: its ids, when it arrived, whether it
 * is read and whether the person sent it, with `sender` (an address, kept on Context's side only to look up the last
 * reply, never sent to Tex). Null for a message that is no signal: a draft, spam, trash, or one missing its ids.
 */
function arrivalOf(message, mailboxAddress) {
  if (message === null || typeof message !== "object") return null;
  const labels = new Set(Array.isArray(message.labelIds) ? message.labelIds.map(String) : []);
  if (labels.has("DRAFT") || labels.has("SPAM") || labels.has("TRASH")) return null;
  const messageId = String(message.id ?? "");
  const threadId = String(message.threadId ?? "");
  const internalDate = Number(message.internalDate);
  if (!isId(messageId) || !isId(threadId) || !isTime(internalDate)) return null;
  const sender = senderAddress(headerOf(message, "From"));
  const own = String(mailboxAddress ?? "").trim().toLowerCase();
  return {
    messageId,
    threadId,
    internalDate,
    read: !labels.has("UNREAD"),
    fromSelf: labels.has("SENT") || (own !== "" && sender === own),
    sender,
  };
}

/** Whether Context looks further (thread starter, sender's last reply) for this arrival: unread mail from someone else. */
function needsLook(arrival) {
  return arrival !== null && !arrival.read && !arrival.fromSelf && arrival.sender !== "";
}

/** Whether the oldest message of a thread (`threads.get`, format metadata) was sent by the person; null when unknown. */
function startedBy(thread) {
  const messages = Array.isArray(thread?.messages) ? thread.messages : [];
  if (messages.length === 0) return null;
  const first = messages.reduce((oldest, message) =>
    Number(message?.internalDate) < Number(oldest?.internalDate) ? message : oldest,
  );
  return Array.isArray(first?.labelIds) && first.labelIds.includes("SENT");
}

/** The Gmail search for the person's sent mail to `sender` within the window, newest first. */
function sentToQuery(sender) {
  return `in:sent to:${sender} newer_than:${SENDER_REPLY_WINDOW_DAYS}d`;
}

/** Epoch milliseconds of a sent message's Date header (falling back to its `internalDate`), or null. */
function sentAt(message) {
  const dated = Date.parse(headerOf(message, "Date"));
  if (Number.isFinite(dated) && dated > 0) return Math.trunc(dated);
  const internal = Number(message?.internalDate);
  return isTime(internal) ? internal : null;
}

/** One signal's facts from an arrival and what the further look found (null where it did not look). */
function mailArrivedFacts(arrival, { startedByPerson = null, senderLastReplyAt = null } = {}) {
  return {
    messageId: arrival.messageId,
    threadId: arrival.threadId,
    internalDate: arrival.internalDate,
    read: arrival.read,
    fromSelf: arrival.fromSelf,
    startedByPerson,
    senderLastReplyAt,
  };
}

module.exports = {
  MAIL_ARRIVED_SIGNAL,
  MAIL_ARRIVED_FLAG,
  MAIL_ARRIVED_PER_PASS,
  SENDER_REPLY_WINDOW_DAYS,
  MAIL_ARRIVED_FIELDS: FIELDS,
  isMailArrived,
  senderAddress,
  arrivalOf,
  needsLook,
  startedBy,
  sentToQuery,
  sentAt,
  mailArrivedFacts,
};

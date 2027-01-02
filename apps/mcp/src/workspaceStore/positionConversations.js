/**
 * Position conversations and replies by reference (SUPA-234 position messaging, `@supa
 * projects/organization-and-authority/position-messaging/brief.md`; Dev2's approval, 2026-12-16).
 *
 * Why: in SUPA-225 a bot answered an ask by opening a new thread in a second note, so the ask kept waiting while the
 * answer sat somewhere else. Two rules stop that here:
 *
 * - **One conversation per pair of positions.** Mail between two positions lives in `inbox/mail/direct/pos-A--pos-B.md`,
 *   the two numbers sorted numerically, so either side writes to the same note and a rename or a new holder changes
 *   nothing about where it is.
 * - **An ask is answered by its reference.** Every ask to a position gets an opaque reference (`r_…`), bound to the
 *   workspace, the note, the thread and the position that owes it. A reply that names it settles exactly that ask and
 *   writes its Step 0 receipt (`obligations.js`); a retry returns the same receipt. A reply that names no reference
 *   settles nothing: it is a new topic, and the caller is shown the open asks it may have meant (the candidates).
 *   Nothing is ever settled by subject.
 *
 * Who may answer is read from the org chart on every call: the position's holder, the Executive assistant
 * holding its person's `mail` power (SUPA-228 Step 0), or the manager's assistant the mail was routed to. A vacant
 * position's asks are worked by its first held manager position. A former holder can do nothing at once. An unknown
 * reference, or one the acting position does not work, is the same bare "stale", so nothing about a hidden thread or
 * position leaks. Kept here: references, ids, names and times; never a message's words.
 */
import { connectionPreference, delegates } from "./asks/withdrawals.js";
import { actingLabel, assistantWithPower } from "../seats/assistantPowers.js";
import { DIRECT_FOLDER } from "../mail/botPairs.js";
import { obligations } from "./obligations.js";
import { chart, chartKept, deliveryOf, seatOf, visible } from "./positionMail.js";

/**
 * The folder a position conversation lives in (Dev2, 2026-12-16: agent mail lives under the inbox, which is a team
 * folder, so a person's own connection can write there; `mail/direct` was not). `mail/direct` is still accepted as the
 * `path` of a `write mail` call (`tools/notes/mailPosition.js`), and lands here.
 */
export { DIRECT_FOLDER };
/** `inbox/mail/direct/pos-2--pos-10.md`: a conversation between two numbered positions. */
const DIRECT = /^inbox\/mail\/direct\/pos-([1-9]\d*)--pos-([1-9]\d*)\.md$/;
/** A reference: `r_` and 20 lowercase letters or digits (100 bits). */
export const REF = /^r_[a-z2-7]{20}$/;
const MAX_HOPS = 16;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const number = (id) => (typeof id === "string" && /^pos-[1-9]\d*$/.test(id) ? Number(id.slice(4)) : null);

/** The conversation note for two numbered positions, or null (not both `pos-N`, or the same one). */
export function conversationPath(a, b) {
  const [x, y] = [number(a), number(b)];
  if (x === null || y === null || x === y) return null;
  return `${DIRECT_FOLDER}/pos-${Math.min(x, y)}--pos-${Math.max(x, y)}.md`;
}

/** The two positions a conversation note is between, or null for any other path. */
export function conversationPositions(path) {
  const match = typeof path === "string" ? DIRECT.exec(path) : null;
  if (match === null || match[1] === match[2] || Number(match[1]) > Number(match[2])) return null;
  return [`pos-${match[1]}`, `pos-${match[2]}`];
}

export const isConversation = (path) => conversationPositions(path) !== null;

const made = new WeakSet();
function prepare(sql) {
  if (made.has(sql)) return;
  sql.exec(
    "CREATE TABLE IF NOT EXISTS ws_mail_refs (ref TEXT PRIMARY KEY, note_id TEXT NOT NULL, thread TEXT NOT NULL, position TEXT NOT NULL, from_position TEXT, at INTEGER NOT NULL, UNIQUE(note_id, thread, position))",
  );
  made.add(sql);
}

function newRef() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  return "r_" + [...bytes].map((b) => alphabet[b & 31]).join("");
}

/** The position that wrote a line: the other side of a conversation note, else the one position its sender holds. */
export function fromPositionOf(current, { path = null, sender, position }) {
  const pair = conversationPositions(path);
  if (pair) {
    const addressed = seatOf(current.seats, position)?.id ?? position;
    if (pair.includes(addressed)) return pair.find((id) => id !== addressed);
  }
  const held = current.seats.filter((s) => s.actor && s.actor === sender);
  return held.length === 1 ? held[0].id : null;
}

/** The ask's reference, made the first time it is asked for. One per note, thread and position. */
export function issueRef(sql, { noteId, thread, position, fromPosition = null, at }) {
  prepare(sql);
  const held = all(sql.exec("SELECT ref FROM ws_mail_refs WHERE note_id = ? AND thread = ? AND position = ?", noteId, thread, position))[0];
  if (held) {
    if (fromPosition) sql.exec("UPDATE ws_mail_refs SET from_position = COALESCE(from_position, ?) WHERE ref = ?", fromPosition, held.ref);
    return held.ref;
  }
  const ref = newRef();
  sql.exec("INSERT INTO ws_mail_refs (ref, note_id, thread, position, from_position, at) VALUES (?, ?, ?, ?, ?, ?)", ref, noteId, thread, position, fromPosition, Number.isSafeInteger(at) ? at : 0);
  return ref;
}

/** The seat that works `id` now: itself when held, else its first held manager position, or null. */
export function workedBy(current, id) {
  const byId = new Map(current.seats.map((s) => [s.id, s]));
  let seat = seatOf(current.seats, id);
  for (let hops = 0; seat && hops <= MAX_HOPS; hops += 1) {
    if (seat.actor) return seat;
    seat = seat.parent ? byId.get(seat.parent) : null;
  }
  return null;
}

/** Whether `seat`, or a position above it, is held back on today's route (`CONTEXT_ORG_CORE_HOLD`). */
function held(current, seat, hold) {
  const byId = new Map(current.seats.map((s) => [s.id, s]));
  for (let at = seat, hops = 0; at && hops <= MAX_HOPS; at = at.parent ? byId.get(at.parent) : null, hops += 1) {
    if ([at.id, ...(at.aliases ?? [])].some((name) => hold.includes(name))) return true;
  }
  return false;
}

/**
 * How `by` may act as position `as` now, from the live chart: `{seat, via, person?, power?, signer}`, or null.
 * - its holder: "atlas for pos-2";
 * - for a person's position, the Executive assistant holding that person's `mail` power for it, or the manager's
 *   assistant role mail was routed to while the person has none: "quill for @lee, under mail".
 * A position held back on today's route (`hold`) is answered only by its holder.
 */
export function actsAs(current, by, as, { now = Date.now(), hold = [], human = false } = {}) {
  const seat = seatOf(current.seats, as);
  if (!seat || typeof by !== "string" || by === "") return null;
  // `by` is a bot's mail name, or with `human` the person's account id: a person acts only as a position they hold, and
  // a bot never as a person's, even one whose account id reads like its name.
  if (seat.actor && seat.actor === by && (seat.kind === "human") === human) return { seat, via: "holder", signer: `${by} for ${seat.id}` };
  if (human || seat.kind === "bot" || !seat.actor || held(current, seat, hold)) return null;
  const positions = current.seats.map((s) => ({ ...s, parent: s.parent ?? null, areas: s.areas ?? [] }));
  const own = assistantWithPower(positions, current.links, seat.id, "mail", now);
  const handler = own ? own.actor : deliveryOf(current, seat.id, now, { hold })?.handler;
  if (!handler || handler !== by) return null;
  return { seat, via: own ? "assistant" : "manager", person: seat.actor, power: "mail", signer: actingLabel(by, seat.actor, "mail") };
}

/** The pending position-mail rows a seat works now, each with its reference. */
function openRows(sql, bots, current, seat, routing) {
  prepare(sql);
  const rows = all(sql.exec("SELECT * FROM ws_position_mail WHERE pending = 1 ORDER BY at, note_id, thread"));
  const out = [];
  for (const row of rows) {
    const addressed = seatOf(current.seats, row.position);
    if (!addressed || !visible(row, addressed, bots)) continue;
    // A bot-held position answers its own mail; a person's or a vacancy's is listed only once it was routed (Step 0).
    if (!(addressed.kind === "bot" && addressed.actor) && !(routing && row.routed)) continue;
    if (workedBy(current, addressed.id)?.id !== seat.id) continue;
    const ref = all(sql.exec("SELECT ref, from_position FROM ws_mail_refs WHERE note_id = ? AND thread = ? AND position = ?", row.note_id, row.thread, row.position))[0];
    out.push({
      ref: ref?.ref ?? issueRef(sql, { noteId: row.note_id, thread: row.thread, position: row.position, fromPosition: fromPositionOf(current, { sender: row.sender, position: row.position }), at: row.at }),
      noteId: row.note_id,
      thread: row.thread,
      position: addressed.id,
      from: row.sender,
      fromPosition: ref?.from_position ?? fromPositionOf(current, { sender: row.sender, position: row.position }),
      at: row.at,
    });
  }
  return out;
}

/**
 * The open asks position `as` works now, oldest first, for `by` acting as it: `{ok: true, items}`, or `{ok: false,
 * error: "access"}` when `by` cannot act as `as`. `routing` is `orgRouting(env, slug)`: false, or `{hold}`.
 */
export function positionInbox(sql, bots, { as, by, now = Date.now(), routing = false, human = false }) {
  const current = chart(sql);
  const acting = actsAs(current, by, as, { now, hold: routing ? routing.hold : [], human });
  if (!acting) return { ok: false, error: "access" };
  return { ok: true, position: acting.seat.id, items: openRows(sql, bots, current, acting.seat, routing) };
}

/**
 * The open asks from position `to` that `as` works: what a reply with no reference may have meant to answer. The
 * caller is shown them and picks one by reference; none is settled.
 */
export function candidatesFrom(sql, bots, { as, by, to, now = Date.now(), routing = false, human = false }) {
  const inbox = positionInbox(sql, bots, { as, by, now, routing, human });
  if (!inbox.ok) return inbox;
  const current = chart(sql);
  const other = seatOf(current.seats, to)?.id ?? null;
  return { ok: true, items: other === null ? [] : inbox.items.filter((item) => item.fromPosition === other) };
}

/**
 * Before a reply by reference is written: whether `by`, acting as `as`, may answer `ref` now. `{ok: true, noteId,
 * thread, position, signer}`; `{ok: true, repeat: true, receipt, …}` when `by` already answered it (a retry); or
 * `{ok: false, error}` with "access" (cannot act as `as`) or "stale" (no such ask, not one `as` works, or answered).
 */
export function answerable(sql, bots, { ref, as, by, now = Date.now(), routing = false, human = false }) {
  prepare(sql);
  const current = chart(sql);
  const acting = actsAs(current, by, as, { now, hold: routing ? routing.hold : [], human });
  if (!acting) return { ok: false, error: "access" };
  const stale = { ok: false, error: "stale" };
  if (typeof ref !== "string" || !REF.test(ref)) return stale;
  const bound = all(sql.exec("SELECT * FROM ws_mail_refs WHERE ref = ?", ref))[0];
  if (!bound) return stale;
  const row = all(sql.exec("SELECT * FROM ws_position_mail WHERE position = ? AND note_id = ? AND thread = ?", bound.position, bound.note_id, bound.thread))[0];
  const addressed = seatOf(current.seats, bound.position);
  if (!row || !addressed || !visible(row, addressed, bots) || workedBy(current, addressed.id)?.id !== acting.seat.id) return stale;
  const found = { ok: true, noteId: bound.note_id, thread: bound.thread, position: addressed.id, signer: acting.signer };
  if (row.pending) {
    if (!(addressed.kind === "bot" && addressed.actor) && !(routing && row.routed)) return stale;
    // An ask handed back to its person past its due time (`obligations.js` `handBack`) is the person's alone now.
    const open = obligations(sql).forPosition({ source: "mail", noteId: bound.note_id, thread: bound.thread, position: addressed.id }).filter((o) => o.receipt === null);
    if (acting.via !== "holder" && open.some((o) => o.via === "returned")) return stale;
    return found;
  }
  // Answered: a retry by the one who answered gets its receipt back; anyone else learns only that it is stale.
  const done = obligations(sql).forPosition({ source: "mail", noteId: bound.note_id, thread: bound.thread, position: addressed.id }).find((o) => o.receipt !== null);
  const receipt = done ? obligations(sql).get(done.id).receipt : null;
  if (receipt && receipt.by === by) return { ...found, repeat: true, receipt: receipt.id };
  return stale;
}

/**
 * After the reply line is written: settle exactly the ask `ref` names, and return its receipt. Its position row stops
 * waiting and its Step 0 obligation gets the receipt, signed "assistant for person, under power" when an assistant
 * answered. Every other ask in the conversation, the same thread's other positions included, is left as it was.
 */
export function settleRef(sql, { ref, by, at, signer = null, acting = null }) {
  prepare(sql);
  const bound = all(sql.exec("SELECT * FROM ws_mail_refs WHERE ref = ?", ref))[0];
  if (!bound || !Number.isSafeInteger(at)) return null;
  sql.exec("UPDATE ws_position_mail SET pending = 0, at = MAX(at, ?) WHERE position = ? AND note_id = ? AND thread = ?", at, bound.position, bound.note_id, bound.thread);
  const store = obligations(sql);
  const key = { source: "mail", noteId: bound.note_id, thread: bound.thread, position: bound.position };
  let owed = store.forPosition(key);
  // An ask indexed before every position ask opened an obligation: open it now, as the holder's, so it has a receipt.
  if (owed.length === 0) {
    store.open({ ...key, owedBy: acting?.person ?? by, at: Math.min(at, bound.at || at) });
    owed = store.forPosition(key);
  }
  const target = owed.find((o) => o.receipt === null) ?? owed[0];
  if (!target) return null;
  const assisted = acting && acting.via !== "holder";
  return {
    receipt: store.settle(target.id, { by, kind: "reply", forWhom: assisted ? acting.person : null, power: assisted ? acting.power : null, at }),
    signer,
  };
}

/**
 * After an ack by reference is written: mark exactly the ask `ref` names as being worked on by `by` (its Step 0
 * obligation's claim, `obligations.js`), and clear nothing. False when it has no open obligation to claim.
 */
export function startRef(sql, { ref, by, at }) {
  prepare(sql);
  const bound = all(sql.exec("SELECT * FROM ws_mail_refs WHERE ref = ?", ref))[0];
  if (!bound || !Number.isSafeInteger(at)) return false;
  const store = obligations(sql);
  const target = store.forPosition({ source: "mail", noteId: bound.note_id, thread: bound.thread, position: bound.position }).find((o) => o.receipt === null);
  return target ? store.startOne(target.id, { by, at }) : false;
}

export const POSITION_MAIL_ACTIONS = Object.freeze(["acts", "inbox", "candidates", "answerable", "settle", "start", "reach", "seat", "withdrawals"]);

/**
 * The object's answer to the gateway's `write mail` and check-in (`ws.bots.position`): one call per action, every
 * path judged by the reader's own clearance (`sees`), so a reference to a note the reader cannot open is "stale" like
 * any other. `pathOf(noteId)` is the note's live path. Names, ids and paths only.
 */
export function servePositionMail(sql, bots, fields, { sees, pathOf, routing = false, now = Date.now() }) {
  // A person sends as their own account only: the reader's account, which the gateway resolved, never a name it passed.
  const human = fields.human === true;
  if (human && (fields.audience !== "member" || typeof fields.userId !== "string" || fields.userId === "" || fields.by !== fields.userId)) return { ok: false, error: "access" };
  const by = typeof fields.by === "string" ? fields.by : "";
  const action = fields.action;
  const opts = { now, routing, human };
  const withPath = (item) => {
    const path = pathOf(item.noteId);
    return path && sees(path) ? { ref: item.ref, path, thread: item.thread, position: item.position, from: item.from, fromPosition: item.fromPosition ?? null, at: item.at } : null;
  };
  if (action === "acts") {
    const current = chart(sql);
    const hold = routing ? routing.hold : [];
    let as = typeof fields.as === "string" && fields.as !== "" ? fields.as : null;
    if (as === null) {
      const mine = current.seats.filter((s) => actsAs(current, by, s.id, { now, hold, human }));
      if (mine.length !== 1) return { ok: false, error: mine.length ? "which" : "access", positions: mine.map((s) => s.id) };
      as = mine[0].id;
    }
    const acting = actsAs(current, by, as, { now, hold, human });
    if (!acting) return { ok: false, error: "access" };
    const toSeat = typeof fields.to === "string" ? seatOf(current.seats, fields.to) : null;
    const to = toSeat?.id ?? null;
    // Each position's title, so a new conversation names them as people read them (Dev2, 2026-12-16).
    const titled = (seat) => (seat && typeof seat.title === "string" && seat.title.trim() !== "" ? { [seat.id]: seat.title.trim() } : {});
    return { ok: true, position: acting.seat.id, to, toBot: toSeat?.kind === "bot" && Boolean(toSeat.actor), signer: acting.signer, titles: { ...titled(acting.seat), ...titled(toSeat) } };
  }
  // The org chart's positions and links, for the mail-reach check on every bot send (`mail/mailReach.js`): ids,
  // kinds, holders' names and parents only.
  if (action === "withdrawals") {
    if (human && !fields.seatRun && fields.ref) return connectionPreference(sql, fields);
    if (!human || fields.seatRun || !fields.as || !["on", "off"].includes(fields.as) || (fields.as === "on" && !fields.to)) return { ok: false, error: "access" };
    return delegates(sql, chart(sql), now, bots, { by, to: fields.as === "on" ? fields.to : null });
  }
  if (action === "reach") {
    // A mail-reach policy an owner enforces still refuses while Organization is off.
    const current = fields.as === "mail-policy" ? chartKept(sql) : chart(sql);
    const seats = current.seats.map((s) => ({ id: s.id, kind: s.kind, ...(fields.as === "ask-policy" && s.handle ? { handle: s.handle } : {}), actor: s.actor ?? null, parent: s.parent ?? null, areas: s.areas ?? [], ...(s.aliases?.length ? { aliases: s.aliases } : {}) }));
    return { ok: true, version: current.version ?? null, seats, links: current.links, ...(fields.as === "ask-policy" ? { delegates: delegates(sql, current, now, bots) } : {}) };
  }
  // One position, for a line sent to it (`tools/notes/mailRoleTo.js`), as the notes say now: named only to a reader who
  // may open its note, and a position that is hidden, missing or named twice is the same "none".
  if (action === "seat") {
    const current = chart(sql);
    const found = current.seats.filter((s) => s.id === fields.as);
    if (found.length !== 1 || typeof found[0].path !== "string" || !sees(found[0].path)) return { ok: false, error: "none" };
    const [{ id, kind, actor }] = found;
    return { ok: true, version: current.version ?? null, seat: { id, kind, actor: actor ?? null } };
  }
  if (action === "inbox" || action === "candidates") {
    const found = action === "inbox" ? positionInbox(sql, bots, { as: fields.as, by, ...opts }) : candidatesFrom(sql, bots, { as: fields.as, by, to: fields.to, ...opts });
    return found.ok ? { ok: true, items: found.items.map(withPath).filter(Boolean) } : found;
  }
  if (action === "answerable" || action === "settle" || action === "start") {
    const check = answerable(sql, bots, { ref: fields.ref, as: fields.as, by, ...opts });
    if (!check.ok) return check;
    const path = pathOf(check.noteId);
    if (!path || !sees(path)) return { ok: false, error: "stale" };
    const bound = all(sql.exec("SELECT from_position FROM ws_mail_refs WHERE ref = ?", fields.ref))[0];
    const found = { ok: true, path, thread: check.thread, position: check.position, fromPosition: bound?.from_position ?? null, signer: check.signer };
    if (check.repeat) return { ...found, repeat: true, receipt: check.receipt };
    if (action === "answerable") return found;
    // An ack by reference: the ask is picked up, not answered (`startRef`).
    if (action === "start") return startRef(sql, { ref: fields.ref, by, at: now }) ? { ...found, working: true } : { ok: false, error: "stale" };
    const acting = actsAs(chart(sql), by, fields.as, { now, hold: routing ? routing.hold : [], human });
    const done = settleRef(sql, { ref: fields.ref, by, at: now, signer: check.signer, acting });
    return done?.receipt ? { ...found, receipt: done.receipt } : { ok: false, error: "stale" };
  }
  return { ok: false, error: "action" };
}

/** `{ref}` for a pending position-mail row, made the first time it is asked for, so every listed ask can be answered by it. */
export function refOfAsk(sql, row) {
  try {
    return { ref: issueRef(sql, { noteId: row.note_id, thread: row.thread, position: row.position, at: row.at }) };
  } catch {
    return {};
  }
}

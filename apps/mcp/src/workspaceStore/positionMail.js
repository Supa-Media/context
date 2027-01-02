// The index owns no message text. The note remains the source for the thread
// and its ACL. Never move a position thread into an occupant's personal queue.
import mail from "../../../../packages/shared/src/mail.cjs";
import folders from "../../../../packages/shared/src/botFolders.cjs";
import { orgChart, orgChartKept, orgIsOn } from "./orgChart.js";
import { assistantWithPower } from "../seats/assistantPowers.js";
import { isWorking, obligationId, obligations, ROLE_MAIL_DUE_MS } from "./obligations.js";
import { leftForPerson } from "./asks/looks.js";
import { orgCoreOn } from "../seats/orgCore.js";
import { TEX, TEX_MAIL_DUE_MS, texInboxIn, wakeTexInbox } from "./texInbox.js";
import { awaitOpening } from "./unopenedApprovals.js";
import { fromPositionOf, isConversation, issueRef } from "./positionConversations.js";
const { cardOwner } = folders;
const { approvalOf } = mail;
/** How far up a chain of vacant positions role mail looks for a holder. */
const MAX_MANAGER_HOPS = 16;
const all = (cursor) => cursor.toArray();
export function preparePositions(sql) {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS ws_position_mail (position TEXT NOT NULL,note_id TEXT NOT NULL,thread TEXT NOT NULL,principal TEXT,sender TEXT NOT NULL,at INTEGER NOT NULL,pending INTEGER NOT NULL,PRIMARY KEY(position,note_id,thread))",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS ws_position_pending ON ws_position_mail(pending,position)",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS ws_position_note ON ws_position_mail(note_id,thread)",
  );
  // `routed`: the entry was sent while CONTEXT_ORG_CORE was on, so a human-held or vacant position's mail reaches the
  // assistant or manager `deliveryOf` names (SUPA-228 Step 0). Entries from before stay where they were.
  const columns = all(sql.exec("SELECT name FROM pragma_table_info('ws_position_mail')")).map((c) => c.name);
  if (!columns.includes("routed")) sql.exec("ALTER TABLE ws_position_mail ADD COLUMN routed INTEGER NOT NULL DEFAULT 0");
  // `expects`: 'accept' where the position asked and has an Answer to accept (`mailStanding.js`), else null.
  if (!columns.includes("expects")) sql.exec("ALTER TABLE ws_position_mail ADD COLUMN expects TEXT");
}
/** The org chart's seats (read from the position notes) and links, as role mail reads them (`orgChart.js`). */
export function chart(sql) {
  return { ...orgChart(sql), texInbox: texInboxIn(sql) };
}
/** The same while Organization is off, to record an answer or a close (`orgChart.js` `orgChartKept`). */
export const chartKept = (sql) => ({ ...orgChartKept(sql), texInbox: texInboxIn(sql) });
// A seat answers to its permanent ID and to the slug it had before numbering.
export const seatOf = (seats, id) => seats.find((s) => s.id === id) ?? seats.find((s) => s.aliases?.includes(id));
export const namesOf = (seat) => [seat.id, ...(seat.aliases ?? [])];

/**
 * The routing settings for this workspace: false while CONTEXT_ORG_CORE is off, else `{hold}`, the positions in
 * `CONTEXT_ORG_CORE_HOLD` (comma or space separated ids) whose subtree keeps today's route. Left out
 * everywhere since 2026-12-16 (every org on the new route); kept as a rollback switch (SUPA-228 Step 0).
 */
export function orgRouting(env, slug) {
  if (!orgCoreOn(env, slug)) return false;
  const said = typeof env?.CONTEXT_ORG_CORE_HOLD === "string" ? env.CONTEXT_ORG_CORE_HOLD : "";
  return { hold: said.split(/[\s,]+/).filter(Boolean) };
}

/**
 * Who answers role mail to `id` under CONTEXT_ORG_CORE (SUPA-228 Step 0, "Role mail"): `{handler, owedBy, via,
 * power}`, or null for today's route. Read from the org chart only.
 *
 * - A vacant position goes up to its first held manager position; a bot there answers it.
 * - A person-held position (or the first person up from a vacancy) goes to the one assistant holding that person's
 *   `mail` power; with none, to the assistant of the nearest person above who has one (the manager's assistant).
 * - A position Tex holds is Tex's while it has an inbox here (`texInbox.js`), and so is a vacancy under it.
 * - A position that is, or sits under, one in `hold` keeps today's route, and so does one with nobody to reach.
 */
export function deliveryOf({ seats, links, texInbox = false }, id, now, { hold = [] } = {}) {
  const byId = new Map(seats.map((s) => [s.id, s]));
  const start = seatOf(seats, id);
  const positions = seats.map((s) => ({ ...s, parent: s.parent ?? null, areas: s.areas ?? [] }));
  const assistantOf = (seat) => {
    const found = assistantWithPower(positions, links, seat.id, "mail", now);
    return found?.kind === "bot" && found.actor ? found : null;
  };
  const chain = [];
  for (let seat = start; seat && chain.length <= MAX_MANAGER_HOPS && !chain.includes(seat); seat = seat.parent ? byId.get(seat.parent) : null)
    chain.push(seat);
  if (chain.some((seat) => namesOf(seat).some((name) => hold.includes(name)))) return null;
  const at = chain.findIndex((seat) => seat.actor);
  if (at < 0) return null;
  const holder = chain[at];
  if (holder.kind === "bot")
    return at === 0 ? null : { handler: holder.actor, owedBy: holder.actor, via: "manager", power: null };
  if (texInbox && holder.tex === true) return { handler: TEX, owedBy: holder.actor, via: "assistant", power: "mail" };
  const own = assistantOf(holder);
  if (own) return { handler: own.actor, owedBy: holder.actor, via: "assistant", power: "mail" };
  for (const above of chain.slice(at + 1)) {
    if (above.kind !== "human" || !above.actor) continue;
    const theirs = assistantOf(above);
    if (theirs && theirs.actor !== holder.actor)
      return { handler: theirs.actor, owedBy: holder.actor, via: "manager", power: "mail" };
  }
  return null;
}

/** A seat whose mail is routed under the flag: held by a person, or held by nobody. */
const routedSeat = (seat) => seat.kind !== "bot" || !seat.actor;
/** The bot to wake for a delivery: Tex is none. */
const botOf = (delivery) => (delivery && delivery.handler !== TEX ? delivery.handler : null);
/** Whether a line is addressed to a position Tex holds and works. */
function toTexSeat(sql, to) {
  if (!to?.startsWith("role:") || !texInboxIn(sql)) return false;
  return seatOf(chartKept(sql).seats, to.slice(5))?.tex === true;
}
export function owner(bots, seat) {
  if (seat?.kind !== "bot" || !seat.actor) return null;
  const card = bots?.cardOfMail(seat.actor);
  return (card && cardOwner(card)) || null;
}
/**
 * A thread begun with somebody's bot in the position is that person's: their next bot there works it, and so do they, or
 * their Tex, once they hold it themselves. Anybody else who takes the position starts with their own threads.
 */
export function visible(row, seat, bots) {
  if (!seat || !row.principal) return Boolean(seat);
  return (seat.kind === "human" ? (seat.handle?.toLowerCase() ?? null) : owner(bots, seat)) === row.principal;
}

// Only explicit addresses create an entry. Subsequent replies stay in that
// thread. Repeated saves cannot reopen a later answer.
//
// Returns the bots to wake for the line: one per addressed position whose handler it reaches, [] for none. A line owed by
// several positions (`[also: role:pos-5, …]`, `mail.cjs` `alsoOf`) opens an entry, a reference and an obligation for
// each, so each position's answer clears its own ask only (SUPA-234, "Group and inbox behavior").
//
// `person`: the account id of the person who wrote this line from their own connection, as the gateway staged it
// before the save (`personLines.js`), or null. A mail name proves nobody; only that id lets a person-held position's
// own holder answer its role mail. `path`: the note's path, so a position conversation's FYI lines owe nothing.
// `due`: when a bot owes its answer to this line (`asks/answerBy.js`), or null.
export function indexPositionLine(sql, bots, noteId, line, { orgCore = false, now = Date.now(), person = null, path = null, due = null, settled = false, owes = null } = {}) {
  const at = Date.parse(line.at);
  let personCleared = [];
  // Every line may be the receipt for an obligation in its thread, whether or not the flag is still on: signed by its
  // mail name, and, when a person wrote it, by their account, so their own reply clears what their position owes.
  if ((line.accepted === true || !["ack", "topic"].includes(line.mailKind)) && Number.isSafeInteger(at)) {
    const kind = line.mailKind === "close" ? "close" : "reply";
    const owed = obligations(sql);
    // Somebody else's Tex writing to a position Tex holds signs the same name, and is no answer from it.
    if (!(line.from === TEX && toTexSeat(sql, line.to))) owed.receipt({ source: "mail", noteId, thread: line.thread, by: line.from, kind, at });
    if (person !== null)
      personCleared = owed.receipt({ source: "mail", noteId, thread: line.thread, by: person, kind, at, account: true });
  }
  // An ack ("on it", "PR opened: <link>") from whoever owes or handles an open obligation in this thread is its pickup:
  // it marks the obligation as being worked on, never answered (`obligations.js` `start`).
  if (line.mailKind === "ack" && line.accepted !== true && line.replyTo && Number.isSafeInteger(at)) {
    const owed = obligations(sql);
    owed.start({ source: "mail", noteId, thread: line.thread, by: line.from, at });
    if (person !== null) owed.start({ source: "mail", noteId, thread: line.thread, by: person, at, account: true });
  }
  const position = line.to?.startsWith("role:") ? line.to.slice(5) : null;
  if (!position && !line.replyTo) return [];
  const entries = all(
    sql.exec(
      "SELECT * FROM ws_position_mail WHERE note_id=? AND thread=?",
      noteId,
      line.thread,
    ),
  );
  if (!position && !entries.length) return [];
  const current = chartKept(sql);
  const { seats } = current;
  const silent = ["close", "ack", "topic"].includes(line.mailKind) && line.accepted !== true;
  for (const row of entries) {
    const seat = seatOf(seats, row.position);
    if (row.at >= at || !visible(row, seat, bots)) continue;
    const delivery = orgCore && row.routed && routedSeat(seat) ? deliveryOf(current, seat.id, now, orgCore) : null;
    const handler = delivery?.handler ?? null;
    if (
      line.mailKind === "close" ||
      (!silent && seat.kind === "bot" && seat.actor === line.from) ||
      (!silent && person !== null && seat.kind === "human" && seat.actor === person) ||
      // The person a routed ask is owed by (a vacancy's manager among them) answered it themselves.
      (!silent && delivery && personCleared.includes(obligationId("mail", noteId, line.thread, delivery.owedBy))) ||
      (!silent && handler && handler === line.from)
    ) {
      sql.exec(
        "UPDATE ws_position_mail SET pending=0,at=? WHERE position=? AND note_id=? AND thread=?",
        at,
        row.position,
        noteId,
        line.thread,
      );
      // A bot-held position's own obligation in this thread clears with it, so a new holder's answer is its receipt too.
      // A person's or a vacancy's is cleared by `receipt` above, by its own rules (a handed-back one only by the person).
      const store = obligations(sql);
      for (const owed of store.forPosition({ source: "mail", noteId, thread: line.thread, position: seat.id }))
        if (owed.receipt === null && owed.via === "holder" && owed.opened_at <= at)
          store.settle(owed.id, { by: line.from, kind: line.mailKind === "close" ? "close" : "reply", at });
    }
  }
  // A settled note still counts as its writer's answer above; it opens nothing and wakes nobody.
  if (!position || silent || settled || line.accepted === true || !orgIsOn(sql)) return [];
  // In a position conversation (SUPA-234) only an ask is owed: a note or a reply with no ask is an FYI, and opens nothing.
  const conversation = isConversation(path);
  // A conversation is between its two positions: a line there is owed by the one it is to, never by others it names.
  const named = [position, ...(conversation ? [] : (line.also ?? []).map((each) => each.slice(5)))];
  const done = new Set();
  const told = [];
  for (const id of named) {
    const addressed = seatOf(seats, id);
    if (!addressed || done.has(addressed.id)) continue;
    done.add(addressed.id);
    const bot = addressOne({ sql, bots, noteId, line, at, entries, current, addressed, position: id, conversation, orgCore, now, path, person, due, owes });
    if (bot && !told.includes(bot)) told.push(bot);
  }
  return told;
}

/** One position a line is addressed to: its entry, reference and obligation; the bot to wake, or null. */
function addressOne({ sql, bots, noteId, line, at, entries, current, addressed, position, conversation, orgCore, now, path, person = null, due = null, owes = null }) {
  // A person's own line is never an FYI to the bot it is addressed to (Seyi, 2026-12-23: his 18:53Z and 18:55Z
  // follow-up questions in "Team Output" were plain replies, so they woke Torvalds but reopened nothing, and no run
  // saw them as owed). It is owed like an ask until that position answers in the thread.
  const personLine = person !== null || (typeof line.from === "string" && line.from.startsWith("@"));
  if (conversation && !personLine && owes === null && !["ask", "interrupt"].includes(line.mailKind)) {
    // An answer in a thread still reaches whoever works the position it is addressed to; a fresh FYI wakes nobody.
    if (!line.replyTo) return null;
    if (!routedSeat(addressed)) return addressed.actor;
    return orgCore ? botOf(deliveryOf(current, addressed.id, now, orgCore)) : null;
  }
  // An Answer to a person is theirs to accept, on their own list (`mailRows/waits.js`): no assistant accepts for them.
  if (owes === "accept" && addressed.kind === "human" && addressed.actor) return null;
  const principal = owner(bots, addressed);
  if (addressed.kind === "bot" && addressed.actor && !principal) return null;
  const existing = entries.find((r) => namesOf(addressed).includes(r.position));
  if (existing && (existing.at >= at || !visible(existing, addressed, bots)))
    return null;
  if (addressed.kind === "human" && person !== addressed.actor && approvalOf(line.text)) awaitOpening(sql, { account: addressed.actor, thread: `${noteId}:${line.thread}`, at, seats: current.seats });
  // Under the flag a person-held or vacant position is routed; a bot-held one is as before.
  const reached = orgCore && routedSeat(addressed) ? deliveryOf(current, position, now, orgCore) : null;
  // What the person writes to their own Tex's position is not an ask on themselves.
  const delivery = reached?.handler === TEX && person === reached.owedBy ? null : reached;
  // An ask a sender routes to itself (to a vacancy it manages) waits in a conversation, owed by its position.
  const routed = delivery !== null && (delivery.handler !== line.from || conversation);
  sql.exec(
    "INSERT INTO ws_position_mail(position,note_id,thread,principal,sender,at,pending,routed,expects) VALUES (?,?,?,?,?,?,1,?,?) ON CONFLICT(position,note_id,thread) DO UPDATE SET sender=excluded.sender,at=excluded.at,pending=1,principal=COALESCE(ws_position_mail.principal,excluded.principal),routed=MAX(ws_position_mail.routed,excluded.routed),expects=excluded.expects",
    existing?.position ?? addressed.id,
    noteId,
    line.thread,
    principal,
    line.from,
    at,
    routed ? 1 : 0,
    owes === "accept" ? owes : null,
  );
  obligations(sql).asked({ noteId, thread: line.thread, position: existing?.position ?? addressed.id }, line.from);
  if (routed) {
    const owed = obligations(sql);
    // Handed to the person once, the thread stays theirs.
    const theirs = delivery.handler === TEX && (approvalOf(line.text) || owed.get(obligationId("mail", noteId, line.thread, delivery.owedBy))?.via === "returned");
    const id = owed.open({
      source: "mail",
      noteId,
      thread: line.thread,
      position: addressed.id,
      owedBy: delivery.owedBy,
      handledBy: delivery.handler,
      power: delivery.power,
      via: delivery.via,
      at,
      askedBy: line.from,
      // An assistant's (or the manager's assistant's) mail is due in a day, Tex's in two hours; past it the alarm hands it back.
      due: delivery.power === null ? due : at + (delivery.handler === TEX ? TEX_MAIL_DUE_MS : ROLE_MAIL_DUE_MS),
    });
    if (theirs && id !== null) owed.passOn(id, at);
    else if (delivery.handler === TEX && id !== null) wakeTexInbox(sql, delivery.owedBy);
  }
  // Every ask held by a position has one reference (`positionConversations.js`) and, for a bot-held one, one
  // obligation owed by its holder: a person's or a vacancy's was opened above, when it was routed.
  if (!routedSeat(addressed) || routed) {
    const kept = existing?.position ?? addressed.id;
    issueRef(sql, { noteId, thread: line.thread, position: kept, fromPosition: fromPositionOf(current, { path, sender: line.from, position: kept }), at });
  }
  if (!routedSeat(addressed)) {
    obligations(sql).open({ source: "mail", noteId, thread: line.thread, position: addressed.id, owedBy: addressed.actor, at, due, askedBy: line.from });
    return addressed.actor;
  }
  return routed ? botOf(delivery) : null;
}

/**
 * Whether `name` picked up this ask with an ack by reference since its latest line (`positionConversations.js`
 * `startRef`), while that claim is live. A newer line from the asker, a lapsed claim, or another holder's is not one.
 */
export function positionAccepted(sql, { note_id: noteId, thread, position, at }, name, now = Date.now()) {
  return obligations(sql)
    .forPosition({ source: "mail", noteId, thread, position })
    .some((row) => row.started_by === name && row.worked_at >= at && isWorking(row, now));
}

export function positionAsks(sql, bots, sees, name, { orgCore = false, now = Date.now() } = {}) {
  if (
    !bots ||
    !all(sql.exec("SELECT 1 FROM ws_position_mail WHERE pending=1 LIMIT 1"))
      .length
  )
    return [];
  const out = [];
  const current = chart(sql);
  for (const seat of current.seats) {
    // A person-held or vacant position's routed mail is listed for whoever handles it now (SUPA-228 Step 0).
    if (routedSeat(seat)) {
      // Flag off: routed entries wait in the position as they did before (rollback keeps every record).
      if (!orgCore || !seat.path || !sees(seat.path)) continue;
      const delivery = deliveryOf(current, seat.id, now, orgCore);
      const handler = delivery?.handler;
      // Tex has no queue: it reads its person's list (`asks/list.js`).
      if (!handler || handler === TEX || (name && handler !== name)) continue;
      const owed = obligations(sql);
      for (const row of namesOf(seat).flatMap((id) =>
        all(sql.exec("SELECT * FROM ws_position_mail WHERE pending=1 AND routed=1 AND position=?", id)),
      )) {
        // Handed back to the person after the assistant let it run late: no longer the assistant's to list.
        if (owed.returned("mail", row.note_id, row.thread, delivery.owedBy)) continue;
        // Been through and left for the person to decide: theirs until something new is said (`asks/looks.js`).
        if (leftForPerson(sql, { noteId: row.note_id, thread: row.thread, owedBy: delivery.owedBy }, now)) continue;
        out.push({
          ...row,
          owedBy: delivery.owedBy,
          assigned: row.at,
          bot: handler,
          kind: "mail",
          addressed: "one",
          ask: 1,
          thread_key: row.thread,
          note_key: row.note_id,
        });
      }
      continue;
    }
    if (
      seat.kind !== "bot" ||
      !seat.actor ||
      (name && seat.actor !== name) ||
      !seat.path ||
      !sees(seat.path)
    )
      continue;
    const principal = owner(bots, seat);
    if (!principal) continue;
    for (const row of namesOf(seat).flatMap((id) =>
      all(sql.exec("SELECT * FROM ws_position_mail WHERE pending=1 AND position=?", id)),
    )) {
      if (row.principal && row.principal !== principal) continue;
      out.push({
        ...row,
        assigned: Math.max(row.at, seat.since ?? 0),
        bot: seat.actor,
        kind: "mail",
        addressed: "one",
        ask: 1,
        thread_key: row.thread,
        note_key: row.note_id,
      });
    }
  }
  return out;
}

export function positionHistory(
  store,
  { position, chartVersion, offset = 0 },
  sees,
) {
  const { sql, rows } = store;
  preparePositions(sql);
  const current = chart(sql);
  const seat = seatOf(current.seats, position);
  if (
    !seat?.actor ||
    !seat.path ||
    !sees(seat.path) ||
    (current.version ?? 0) !== chartVersion ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    return { served: false };
  const threads = [];
  const order = (a, b) => b.at - a.at || a.note_id.localeCompare(b.note_id) || a.thread.localeCompare(b.thread);
  const mailRows = namesOf(seat)
    .flatMap((id) => all(sql.exec("SELECT * FROM ws_position_mail WHERE position=?", id)))
    .sort(order);
  for (const row of mailRows) {
    if (!visible(row, seat, store.areaRoutines?.bots)) continue;
    const path = rows.byNoteId(row.note_id)?.path;
    if (!path || !sees(path)) continue;
    if (offset-- > 0) continue;
    if (threads.length === 50) return { served: true, threads, more: true };
    threads.push({
      path,
      thread: row.thread,
      from: row.sender,
      at: row.at,
      open: !!row.pending,
    });
  }
  return { served: true, threads, more: false };
}

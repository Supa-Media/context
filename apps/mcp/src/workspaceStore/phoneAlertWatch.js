/**
 * Which people a new message is for, and telling their phones (SUPA-376,
 * `docs/decisions/communications/phone-alerts.md`). The workspace's object knows who is in it, what they may open and
 * what they have read, so it decides here; each person's own object holds their phones and sends (`phoneSend.js`).
 *
 * A message that lands is queued by its ids for `WAIT_MS`, then judged once, right before it is sent: still there, for
 * this person, one they may open, and not read yet. Nothing is decided when it lands, so there is no older answer to go
 * stale. Where this object can't decide (`commentReach.js` `personReader`) nobody is told.
 *
 * Mail is for a person when it is:
 *   - to them by name, or to a position they hold, one of several included (`[also: …]`);
 *   - to everyone, in a two-way chat of theirs or a group they are in.
 * Mail to a position their Tex works (`texInbox.js`) is for them only once it is theirs: an approval at once, anything
 * else when Tex passes it on or leaves it two hours. No line lands then, so the hand-over queues the alert itself.
 * Never their own line, and never an "on it", a close or a new topic. A comment is for them when it mentions them, or
 * answers a thread they wrote in (`commentTags.js` says which).
 *
 * The queue is a side effect of a save and never fails one.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import { isPersonMember } from "../mail/botGroups.js";
import { personReader, userOfHandle } from "./commentReach.js";
import { groupIn, readSides, withOf } from "./mailRows/chatSides.js";
import { mailReader } from "./mailRows/reader.js";
import { cardsOf, handlesKept, pairOf, seatsOf } from "./mailRows/sameChat.js";
import { MAIL_ROW_TABLES as T } from "./mailRows/schema.js";
import { mailSeen } from "./mailRows/seen.js";
import { passedTo } from "./mailRows/texMail.js";
import { seatOf } from "./positionMail.js";
import { TEX } from "./texInbox.js";

const { alsoOf, mailName } = mail;

export const WAIT_MS = 10_000;
/** A message older than this when it is first seen here is a moved note, an import or a repair, never news. */
export const FRESH_MS = 10 * 60 * 1000;
/** A message told is remembered this long, so a later save of its note never tells it again. */
const TOLD_KEPT_MS = 24 * 60 * 60 * 1000;
/** A message still waiting this long after it landed, as when the service was off, is no longer news. */
const LATE_MS = 60 * 60 * 1000;
const LEASE_MS = 60_000;
const MAX_TRIES = 4;
const PER_RUN = 50;
const LOUD = Object.freeze(["ask", "reply", "note"]);
/** The kind of an alert for mail Tex had that is now the person's; its `at` is when it became theirs. */
const HANDED = "handed";
const isMail = (entry) => entry.kind === "mail" || entry.kind === HANDED;

const SCHEMA = [
  // `ref` is the mail row's id, or the comment's note, thread and time; `who` is an account, or '' for a mail line not judged yet.
  `CREATE TABLE IF NOT EXISTS ws_phone_alerts (ref TEXT NOT NULL, who TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, note_id TEXT NOT NULL, thread TEXT NOT NULL, at INTEGER NOT NULL, due INTEGER, tries INTEGER NOT NULL DEFAULT 0, count INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (ref, who))`,
  `CREATE INDEX IF NOT EXISTS ws_phone_alerts_due ON ws_phone_alerts (due) WHERE due IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS ws_phone_alerts_at ON ws_phone_alerts (at)`,
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The account of the person who holds `seat`, whose `actor` may be a name kept from before accounts. */
const holderOf = (store, seat, now) => (store.members.member(seat.actor) !== null ? seat.actor : typeof seat.handle === "string" ? userOfHandle(store, store.commentPings, seat.handle, now) : null);

/**
 * The people here one mail row is for: `[{ userId, from, ask, viaTex }]`, `from` the sender's name as each may see it, `ask`
 * whether it waits on them, `viaTex` whether it reached them only by a position Tex holds.
 */
export function peopleFor(store, row, now = Date.now()) {
  const { sql, members } = store;
  const seats = seatsOf(sql);
  const own = members.getMeta?.("identity");
  const known = handlesKept(sql);
  /** A person a line names without their `@`, as mail outside a position conversation does; a bot of that name comes first. */
  const named = (name) => {
    const held = new Set(known.filter((each) => mailName(each.handle) === name).map((each) => each.account));
    return held.size === 1 && !cardsOf(store).byMail.has(name) ? [...held][0] : null;
  };
  const accountOf = (name) => {
    if (typeof name !== "string") return null;
    if (name.startsWith("@")) return userOfHandle(store, store.commentPings, name, now);
    const seat = seatOf(seats, name.startsWith("role:") ? name.slice(5) : name);
    if (seat === undefined) return named(name);
    if (seat.kind !== "human") return null;
    return holderOf(store, seat, now);
  };
  const accounts = (names) => new Set([...names].map(accountOf).filter((id) => id !== null && members.member(id) !== null));

  const noteRow = all(sql.exec(`SELECT note_id, chat, gone, grouped FROM ${T.notes} WHERE note_id = ?`, row.note_id))[0];
  if (noteRow === undefined) return [];
  const toAll = row.recipient === null || row.recipient === "everyone";
  const pair = pairOf(row.chat);
  const group = groupIn([noteRow]);
  const sides = !toAll ? [row.recipient, ...alsoOf(row.text, row.recipient)] : pair !== null ? pair : group !== null ? group.members.filter(isPersonMember) : readSides({ sql }, row.note_id);
  const found = accounts(sides);
  const direct = accounts([...sides].filter((name) => seatOf(seats, String(name).replace(/^role:/, ""))?.tex !== true));
  found.delete(accountOf(row.sender));

  const path = store.rows.byNoteId(row.note_id)?.path ?? null;
  const people = [];
  for (const userId of found) {
    const opens = personReader(store, userId, now);
    if (path === null || opens(path) !== true) continue;
    const judge = { sees: (each) => typeof each?.path === "string" && opens(each.path) === true };
    const handles = own?.kind === "personal" && members.member(userId)?.role === "owner" ? [`@${own.slug}`] : [];
    const reader = mailReader(store, { userId, handles }, judge);
    // Their own line signed another way, such as by the position they hold.
    if (reader.isMe(row.sender)) continue;
    // Tex has it, or has finished it: not theirs, as their Mail shows it. With Tex's inbox off, `texSeats` is empty.
    const viaTex = !direct.has(userId);
    if (viaTex && reader.texSeats.size > 0 && !passedTo({ sql, reader, now, sees: () => true }, row.note_id).some((each) => each.id === row.thread)) continue;
    // A line to everyone in a note many write in is nobody's in particular.
    if (toAll && group === null && withOf({ reader, sidesOf: (id) => readSides({ sql }, id) }, row.chat, [noteRow]).parties.length > 1) continue;
    const from = reader.describe(reader.idOf(row.sender) ?? row.sender);
    // A plain message leaves its thread waiting too, so an earlier line counts only where it was sent as an ask.
    const waits = all(sql.exec(`SELECT t.waiting_on FROM ${T.threads} t WHERE t.id = ? AND t.state = 'waiting' AND EXISTS (SELECT 1 FROM ${T.messages} m WHERE m.thread = t.id AND m.recipient = t.waiting_on AND m.mail_kind = 'ask')`, row.thread))[0]?.waiting_on ?? null;
    // Owed by several positions, the thread waits on the first of them and the line still asks each.
    people.push({ userId, from: from.name, ask: reader.isMe(waits) || accountOf(waits) === userId || (!toAll && row.mail_kind === "ask"), viaTex });
  }
  return people;
}

/**
 * @param {any} sql the workspace object's SQL
 * @param {{store: any, enabled: () => boolean, arm: () => void, now?: () => number, profilesFor?: (people: {userId: string, personalWorkspaceId: string}[]) => Promise<Map<string, {name?: string}>>}} deps
 *   `profilesFor` is the control plane's names for this workspace's members (`controlPlane/accessProfiles.js`).
 */
export function phoneAlertWatch(sql, { store, enabled, arm, now = Date.now, profilesFor }) {
  for (const statement of SCHEMA) sql.exec(statement);
  const { rows, members } = store;

  const queue = (entry) => {
    const at = now();
    if (!(entry.at > at - FRESH_MS)) return false;
    const had = all(sql.exec(`SELECT 1 FROM ws_phone_alerts WHERE ref = ? LIMIT 1`, entry.ref)).length > 0 && entry.who === "";
    if (had) return false;
    sql.exec(`INSERT INTO ws_phone_alerts (ref, who, kind, note_id, thread, at, due) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(ref, who) DO NOTHING`, entry.ref, entry.who, entry.kind, entry.noteId, entry.thread, entry.at, at + WAIT_MS);
    return true;
  };

  /** One queued row as the alerts it is now: `[{ userId, from }]`, less anyone who has read it. */
  function judged(entry) {
    if (isMail(entry)) {
      const handed = entry.kind === HANDED;
      const row = all(sql.exec(`SELECT * FROM ${T.messages} WHERE id = ? AND archived IS NULL`, entry.ref))[0];
      if (row === undefined || !LOUD.includes(row.kind)) return [];
      // Answered or closed since it was handed over: nothing is left to tell.
      if (handed && !all(sql.exec(`SELECT 1 FROM ws_obligations WHERE source = 'mail' AND note_id = ? AND thread = ? AND via = 'returned' AND receipt IS NULL LIMIT 1`, entry.note_id, entry.thread.slice(entry.note_id.length + 1))).length) return [];
      const handedOver = (userId) => all(sql.exec(`SELECT 1 FROM ws_phone_alerts WHERE ref = ? AND who = ? AND kind = ?`, entry.ref, userId, HANDED)).length > 0;
      return peopleFor(store, row, now()).filter(({ userId, viaTex }) => {
        if (entry.who !== "" && entry.who !== userId) return false;
        // One alert, not two: a line that also named them told them when it landed, and one passed on before it was
        // judged is told by the hand-over's own entry.
        if (handed ? !viaTex : viaTex && handedOver(userId)) return false;
        return mailSeen(sql).at(userId, row.thread) < (handed ? entry.at : row.at);
      });
    }
    const [item] = store.commentPings.itemsOf([entry.who]).filter((each) => each.noteId === entry.note_id && each.thread === entry.thread);
    if (item === undefined || item.answeredAt !== null) return [];
    const userId = userOfHandle(store, store.commentPings, entry.who, now());
    const path = rows.byNoteId(entry.note_id)?.path ?? null;
    if (userId === null || path === null || members.member(userId) === null) return [];
    const opens = personReader(store, userId, now());
    if (opens(path) !== true) return [];
    const reader = mailReader(store, { userId, handles: [entry.who] }, { sees: (each) => typeof each?.path === "string" && opens(each.path) === true });
    return [{ userId, from: typeof item.from === "string" ? reader.describe(reader.idOf(item.from) ?? item.from).name : null }];
  }

  /**
   * A person who sent is known here by their `@handle`; their own name is on their account. One ask for all of a run's
   * senders, members only. No name kept, or no answer, leaves the handle: a name never holds an alert back.
   */
  async function namesOfSenders(senders) {
    const asked = new Map();
    for (const from of new Set(senders)) {
      if (typeof from !== "string" || !from.startsWith("@")) continue;
      const userId = userOfHandle(store, store.commentPings, from, now());
      const member = userId === null ? null : members.member(userId);
      if (member !== null) asked.set(from, { userId, personalWorkspaceId: member.personalWorkspaceId });
    }
    const names = new Map();
    if (asked.size === 0 || profilesFor === undefined) return names;
    try {
      const found = await profilesFor([...asked.values()]);
      for (const [from, { userId }] of asked) {
        const name = found.get(userId)?.name?.trim();
        if (name) names.set(from, name);
      }
    } catch (error) {
      console.log(JSON.stringify({ event: "phone_alert_unnamed", reason: String(error?.name ?? "Error") }));
    }
    return names;
  }

  async function tell({ entry, person: { userId, from, ask }, count }) {
    const member = members.member(userId);
    const person = member === null ? null : store.reach(member.personalWorkspaceId);
    if (person === null) return false;
    const kind = ask === true ? "ask" : isMail(entry) ? "mail" : entry.kind;
    const seenAt = isMail(entry) ? mailSeen(sql).at(userId, entry.thread) : 0;
    try {
      const answer = await person.call("person.phones.alert", { personalWorkspaceId: member.personalWorkspaceId, workspaceId: rows.workspaceId(), noteId: entry.note_id, thread: entry.thread, kind, from, count, seenAt });
      // How long a message took to be handed over, for the 30-second goal. No name, note or person.
      if (answer?.sent > 0) console.log(JSON.stringify({ event: "phone_alert_sent", kind, phones: answer.sent, ms: now() - entry.at }));
      return answer?.retry === true;
    } catch (error) {
      return error?.refused !== true;
    }
  }

  return {
    /** Mail landed (`mailRows/seams.js` `changed`). */
    mailChanged({ note_id: noteId, threads = [], what }) {
      if (what !== "message" || !enabled()) return;
      let queued = false;
      for (const thread of threads) {
        const fresh = all(sql.exec(`SELECT id, at, kind FROM ${T.messages} WHERE thread = ? AND archived IS NULL AND at > ? ORDER BY seq DESC LIMIT ?`, thread, now() - FRESH_MS, PER_RUN));
        for (const row of fresh) if (LOUD.includes(row.kind)) queued = queue({ ref: row.id, who: "", kind: "mail", noteId, thread, at: Number(row.at) }) || queued;
      }
      if (queued) arm();
    },

    /** Obligations, as they were before, whose handler left them to the person who owes them (`texInbox.js` `tellHandedBack`). Only Tex's alert: a bot assistant's told the person when it landed. */
    handedOver(rowsBefore) {
      if (!enabled()) return;
      let queued = false;
      for (const row of rowsBefore) {
        if (row.source !== "mail" || row.handled_by !== TEX) continue;
        const thread = `${row.note_id}:${row.thread}`;
        const line = all(sql.exec(`SELECT id FROM ${T.messages} WHERE thread = ? AND archived IS NULL AND at = ? ORDER BY mail_kind = 'ask' DESC, seq DESC LIMIT 1`, thread, row.opened_at))[0];
        const seat = seatOf(seatsOf(sql), row.position);
        const who = members.member(row.owed_by) !== null ? row.owed_by : seat?.kind === "human" ? holderOf(store, seat, now()) : null;
        if (line !== undefined && who !== null) queued = queue({ ref: line.id, who, kind: HANDED, noteId: row.note_id, thread, at: now() }) || queued;
      }
      if (queued) arm();
    },

    /** A comment reached a person (`commentTags.js`): `reason` is `mention`, or `following` for one who wrote in the thread. */
    commented({ who, noteId, thread, at, reason, wrote }) {
      if (!enabled() || typeof who !== "string" || !who.startsWith("@")) return;
      const kind = reason === "mention" ? "mention" : reason === "following" && wrote === true ? "reply" : null;
      if (kind !== null && queue({ ref: `c:${noteId}:${thread}:${at}`, who, kind, noteId, thread, at })) arm();
    },

    wake: () => (enabled() ? (all(sql.exec(`SELECT MIN(due) AS due FROM ws_phone_alerts WHERE due IS NOT NULL`))[0]?.due ?? null) : null),

    async run() {
      if (!enabled()) return;
      const started = now();
      sql.exec(`DELETE FROM ws_phone_alerts WHERE at < ?`, started - TOLD_KEPT_MS);
      const due = all(sql.exec(`SELECT * FROM ws_phone_alerts WHERE due <= ? ORDER BY due LIMIT ?`, started, PER_RUN));
      // Several messages in one thread are one alert: the newest speaks for them.
      const alerts = new Map();
      const unjudged = [];
      for (const entry of due) {
        // Held a minute while it is worked on, so an object that stops here tries again and a second run does not.
        sql.exec(`UPDATE ws_phone_alerts SET due = ? WHERE ref = ? AND who = ?`, started + LEASE_MS, entry.ref, entry.who);
        if (entry.at < started - LATE_MS) continue;
        let people;
        try {
          people = judged(entry);
        } catch (error) {
          // One message that can't be judged never holds back the others.
          console.log(JSON.stringify({ event: "phone_alert_unjudged", reason: String(error?.name ?? "Error") }));
          unjudged.push(entry);
          continue;
        }
        for (const person of people) {
          const key = `${person.userId}|${entry.thread}`;
          const held = alerts.get(key);
          const count = (held?.count ?? 0) + entry.count;
          alerts.set(key, held === undefined || held.entry.at <= entry.at ? { entry, person, count } : { ...held, count });
        }
      }
      const names = await namesOfSenders([...alerts.values()].map((each) => each.person.from));
      const again = await Promise.all([...alerts.values()].map(async (each) => {
        const person = { ...each.person, from: names.get(each.person.from) ?? each.person.from };
        return (await tell({ ...each, person })) ? each : null;
      }));
      for (const entry of due) sql.exec(`UPDATE ws_phone_alerts SET due = NULL WHERE ref = ? AND who = ?`, entry.ref, entry.who);
      for (const entry of unjudged) {
        const tries = entry.tries + 1;
        sql.exec(`UPDATE ws_phone_alerts SET due = ?, tries = ? WHERE ref = ? AND who = ?`, tries >= MAX_TRIES ? null : now() + WAIT_MS * 3 ** tries, tries, entry.ref, entry.who);
        if (tries >= MAX_TRIES) console.log(JSON.stringify({ event: "phone_alert_given_up", tries }));
      }
      for (const each of again) {
        if (each === null) continue;
        const { entry, person, count } = each;
        const tries = entry.tries + 1;
        if (tries >= MAX_TRIES) {
          console.log(JSON.stringify({ event: "phone_alert_given_up", tries }));
          continue;
        }
        sql.exec(
          `INSERT INTO ws_phone_alerts (ref, who, kind, note_id, thread, at, due, tries, count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(ref, who) DO UPDATE SET due = excluded.due, tries = excluded.tries, count = excluded.count`,
          entry.ref, isMail(entry) ? person.userId : entry.who, entry.kind, entry.note_id, entry.thread, entry.at, now() + WAIT_MS * 3 ** tries, tries, count,
        );
      }
    },
  };
}

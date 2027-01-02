/**
 * A new ask on a person wakes their executive assistant (SUPA-254; Seyi, 2026-12-23 11:22 AM ET: "ok, lets have a new
 * ask wake my EA whoever it is, thats important"). This replaces the SUPA-292 rule that a person's asks wake nobody.
 *
 * The assistant already sees the person's asks in its own check-in (`forPerson.js`). This wakes it when one is new, so
 * it does not wait for its next check:
 *
 * - **The same list.** Who the assistant is and which asks count are read from `forPerson.js` (`assisted`, `asksOf`):
 *   the person card's `delegate:`, read at wake time, never a name kept here; mail asks, comments that tag them,
 *   `assignee:` lines and lifecycle steps; never a review, an ask the assistant made itself, one closed, or one left for
 *   the person with nothing new since. So the wake and the list never disagree, and changing the assistant just works.
 * - **New is a version.** An ask's version is when it was asked or, for a mail ask, the newest line in its thread that is
 *   neither the assistant's nor the person's own, nor an ack, a close or a topic. Each assistant is woken for a version
 *   once (`ws_person_ask_told`), so re-saving wakes nobody and the assistant's own reply does not wake it again. Only a
 *   version from the last hour wakes: a backlog, a new assistant's first look, or the first run after this shipped is
 *   the check's to show, not a burst of calls.
 * - **One wake per burst.** A save marks the list to be read `DEBOUNCE_MS` later on the object's alarm, and never sooner
 *   than `MIN_GAP_MS` after the last read; whatever arrived by then is one wake per assistant, naming the newest ask and
 *   listing every note and sender.
 * - **A view, never a handover.** Nothing is added to the assistant's queue (`botInbox.js`), so nothing counts against
 *   its 50 places or its open asks, and the person can still answer or close it with no assistant running.
 * - **Never twice by two paths.** A mail ask handled by the assistant under the person's `mail` power is already told to
 *   it through its own queue (`positionMail.js`, `botMail.js`), so it is left out here.
 * - **What a wake says.** `type: "wake"`, the bot, `for_person` (whose ask it is), and the newest ask: who asked, its note,
 *   thread, topic and words. Every call passes `hookClearance.js` (`clearForHook`): a note the assistant can't read is
 *   never named, nor its topic or words. A managed runner is woken with the bot's name alone (`forRunner`).
 * - **Missed once, woken again.** An assistant that has not checked in `AGAIN_AFTER_MS` after a wake is woken once more,
 *   the same 5 minutes as `botWake.js`. A failed wake never fails a save: it is only ever called from the alarm.
 * - **Tex is not woken here.** Tex as someone's assistant has no list here (`delegateOfPrincipal` is null for Tex), and
 *   Tex's Worker takes no "an ask waits on your person" signal yet; that needs the contract and Tex's repository.
 *
 * On by default; `CONTEXT_PERSON_ASK_WAKE=off` (or `0`, `false`, `no`) is the switch. What it keeps: bot names, ask ids
 * and times. Never a note, a path or a message's words.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import { WAKE_AFTER_MS } from "../botWake.js";
import { handleReader } from "../commentReach.js";
import { askLine } from "../hookClearance.js";
import { MAIL_ROW_TABLES as T } from "../mailRows/schema.js";
import { asksOf, assisted, threadOf } from "./forPerson.js";

const { SILENT_KINDS } = mail;

/** How long after a save the list is read: saves this close together make one wake. */
export const DEBOUNCE_MS = 3 * 1000;
/** Sweeps run at most this often (`dueTimes.js` `gap`): each reads every assistant's list, so a busy hour is not a read per save. */
export const MIN_GAP_MS = 20 * 1000;
/** Only an ask whose version is this recent wakes. */
export const FRESH_MS = 60 * 60 * 1000;
/** An assistant not checked in this long after a wake is woken once more (`botWake.js`). */
export const AGAIN_AFTER_MS = WAKE_AFTER_MS;
/** Notes and senders one wake lists, at most. */
const LIST_MAX = 20;
/** Assistants woken in one run, at most; the rest on the next. */
const MAX_WAKES_PER_RUN = 20;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_person_ask_told (bot TEXT NOT NULL, ask TEXT NOT NULL, version INTEGER NOT NULL, PRIMARY KEY (bot, ask)) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS ws_person_ask_told_version ON ws_person_ask_told (version)",
  "CREATE TABLE IF NOT EXISTS ws_person_ask_woken (bot TEXT PRIMARY KEY, at INTEGER NOT NULL, again INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_person_ask_woken_due ON ws_person_ask_woken (again, at)",
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const OBLIGATION = /^ob-([1-9]\d{0,15})$/;

/** Whether the switch is on: everything but an explicit `off` (or `0`, `false`, `no`). */
export function personAskWakeOn(env) {
  const value = typeof env?.CONTEXT_PERSON_ASK_WAKE === "string" ? env.CONTEXT_PERSON_ASK_WAKE.trim().toLowerCase() : "";
  return !["off", "0", "false", "no"].includes(value);
}

/** Whether the ask is role mail the bot handles under the person's `mail` power: its own queue tells it already. */
function viaMailPower(sql, ask, bot) {
  const ref = OBLIGATION.exec(ask.ask);
  if (ref === null) return false;
  const row = all(sql.exec("SELECT handled_by, power FROM ws_obligations WHERE rowid = ?", Number(ref[1])))[0];
  return row?.power === "mail" && row.handled_by === bot;
}

/** When the ask was last news to its assistant: asked, or a mail thread's newest line by anyone else that says something. */
function versionOf(sql, ask, bot, handle) {
  const asked = Number(ask.since);
  if (ask.source !== "mail" || typeof ask.thread !== "string") return asked;
  const said = all(sql.exec(
    `SELECT MAX(at) AS at FROM ${T.messages} WHERE thread = ? AND archived IS NULL AND sender NOT IN (?, ?) AND COALESCE(mail_kind, '') NOT IN (SELECT value FROM json_each(?))`,
    ask.thread, bot, handle, JSON.stringify(SILENT_KINDS),
  ))[0]?.at;
  return Number.isSafeInteger(said) ? Math.max(asked, said) : asked;
}

/**
 * `{noted, wake, run}` over the object's store. `tell(message)` is the object's one bot call (`workspaceStore.js`
 * `tellBot`); `judgeFor(handle)` is the person's own clearance, as their asks are listed for them; `line(ask)` is
 * `{text?, topic?}` of a mail ask's line (`hookClearance.js` `askLine`); `lastCheck(bot)` its last check-in or null.
 *
 * @param {any} store
 * @param {{tell: (message: object) => unknown, judgeFor: (handle: string) => {sees: (row: any) => boolean}, enabled?: () => boolean, lastCheck?: (bot: string) => number | null, line?: (ask: object) => {text?: string, topic?: string}, arm?: () => void, now?: () => number}} deps
 */
export function personAskWake(store, { tell, judgeFor, enabled = () => true, paused = () => false, lastCheck = () => null, line = () => ({}), arm = () => {}, defer = (work) => queueMicrotask(work), now = Date.now }) {
  const { sql } = store;
  for (const statement of SCHEMA) sql.exec(statement);
  let dirty = null;

  const call = (message) => {
    try {
      Promise.resolve(tell(message)).catch(() => null);
    } catch {
      // A wake never fails the alarm; the assistant's check still lists what waits.
    }
  };

  /** One wake for one assistant: whose, the newest ask, and every note and sender among those that are new. */
  function messageFor(bot, handle, fresh) {
    const ranked = [...fresh].sort((a, b) => b.version - a.version);
    const top = ranked[0].ask;
    const words = top.source === "mail" && typeof top.from === "string" ? line({ note: top.note, from: top.from, thread: threadOf(top) }) : {};
    const topic = typeof top.topic === "string" && top.topic !== "" ? top.topic : words.topic;
    return {
      type: "wake",
      bot,
      for_person: handle,
      ...(typeof top.from === "string" && top.from !== "" ? { from: top.from } : {}),
      note: top.note,
      // A mail ask's thread; anything else is keyed in its note by a name no webhook reads as a thread.
      ...(top.source === "mail" ? { thread: threadOf(top) } : {}),
      ...(typeof topic === "string" && topic !== "" ? { topic } : {}),
      ...(typeof words.text === "string" ? { text: words.text } : {}),
      notes: [...new Set(ranked.map((each) => each.ask.note))].slice(0, LIST_MAX),
      senders: [...new Set(ranked.map((each) => each.ask.from).filter((from) => typeof from === "string" && from !== ""))].slice(0, LIST_MAX),
    };
  }

  /** Reads every assistant's list once, and wakes each that has something new. → the bots woken. */
  function sweep(at) {
    const woke = [];
    if (!store.mailRows) return woke;
    const told = (bot, ask) => all(sql.exec("SELECT version FROM ws_person_ask_told WHERE bot = ? AND ask = ?", bot, ask))[0]?.version ?? null;
    for (const { bot, account, handle } of assisted(store)) {
      if (woke.length >= MAX_WAKES_PER_RUN) break;
      let waiting = [];
      try {
        waiting = asksOf(store, bot, { account, handle }, judgeFor(handle), at);
      } catch {
        continue;
      }
      const fresh = [];
      for (const ask of waiting) {
        if (viaMailPower(sql, ask, bot)) continue;
        const version = versionOf(sql, ask, bot, handle);
        if (!Number.isSafeInteger(version) || version < at - FRESH_MS) continue;
        const was = told(bot, ask.ask);
        if (was !== null && version <= Number(was)) continue;
        fresh.push({ ask, version });
      }
      if (fresh.length === 0) continue;
      for (const { ask, version } of fresh) {
        sql.exec("INSERT INTO ws_person_ask_told (bot, ask, version) VALUES (?, ?, ?) ON CONFLICT(bot, ask) DO UPDATE SET version = excluded.version", bot, ask.ask, version);
      }
      sql.exec("INSERT INTO ws_person_ask_woken (bot, at, again) VALUES (?, ?, 0) ON CONFLICT(bot) DO UPDATE SET at = excluded.at, again = 0", bot, at);
      call(messageFor(bot, handle, fresh));
      woke.push(bot);
    }
    // A version past the window never wakes again, so what it was told of is no longer needed.
    sql.exec("DELETE FROM ws_person_ask_told WHERE version < ?", at - FRESH_MS);
    return woke;
  }

  /** Each assistant woken `AGAIN_AFTER_MS` ago that has not checked in since, woken once more with its name alone. */
  function again(at) {
    const woke = [];
    for (const row of all(sql.exec("SELECT bot, at FROM ws_person_ask_woken WHERE again = 0 AND at <= ?", at - AGAIN_AFTER_MS))) {
      sql.exec("UPDATE ws_person_ask_woken SET again = 1 WHERE bot = ?", row.bot);
      const checked = lastCheck(row.bot);
      if (checked !== null && checked >= Number(row.at)) continue;
      call({ type: "wake", bot: row.bot });
      woke.push(row.bot);
    }
    sql.exec("DELETE FROM ws_person_ask_woken WHERE again = 1 AND at < ?", at - FRESH_MS);
    return woke;
  }

  return {
    /**
     * A note was saved: the lists are read again `DEBOUNCE_MS` from the first save not yet read. Runs inside the write,
     * so it only marks; the alarm is armed once the write has landed.
     */
    noted(at = now()) {
      if (dirty !== null || !enabled()) return;
      dirty = at;
      defer(() => {
        try {
          arm();
        } catch {
          // The next alarm or write arms it.
        }
      });
    },
    /** Bots is on again (`botsSwitch.js`): the lists are read now, for asks of a person that came meanwhile. */
    resume(at = now()) {
      if (!enabled()) return;
      dirty = at - DEBOUNCE_MS;
      arm();
    },
    /** When the alarm should next run for this, or null. */
    wake() {
      if (paused()) return null;
      const pending = dirty === null ? null : dirty + DEBOUNCE_MS;
      const next = all(sql.exec("SELECT MIN(at) AS at FROM ws_person_ask_woken WHERE again = 0"))[0]?.at;
      const second = Number.isSafeInteger(next) ? next + AGAIN_AFTER_MS : null;
      const times = [pending, second].filter((each) => each !== null);
      return times.length === 0 ? null : Math.min(...times);
    },
    /** `{woke, again}`: the assistants woken for new asks, and those woken once more. */
    run(at = now()) {
      // While Bots is off what was saved waits, as does a second call.
      if (paused()) return { woke: [], again: [] };
      const on = enabled();
      const due = dirty !== null && at >= dirty + DEBOUNCE_MS;
      if (due || !on) dirty = null;
      return { woke: due && on ? sweep(at) : [], again: on ? again(at) : [] };
    },
  };
}

/**
 * One person's clearance for one sweep. Their list asks about every row, often about the same few notes, so what the
 * person may read is worked out once and each note is judged once: worked out again for every row, a sweep held the whole
 * workspace for 32 seconds (production, 2026-12-23).
 */
function judgeOf(reader) {
  const known = new Map();
  return {
    sees: (row) => {
      const path = row?.path;
      if (typeof path !== "string") return false;
      if (!known.has(path)) known.set(path, reader(path) === true);
      return known.get(path);
    },
  };
}

/**
 * The workspace object's own wiring (`workspaceStore.js`): its one bot call, the person's clearance as their asks are
 * listed for them (`commentReach.js` `handleReader`), the switch, the assistant's last check-in and a mail ask's line.
 */
export function personAskWakeHere(store, { env, tell, inbox, arm }) {
  return personAskWake(store, {
    tell,
    judgeFor: (handle) => judgeOf(handleReader(store, store.commentPings, handle)),
    enabled: () => personAskWakeOn(env),
    paused: () => store.botsSwitch?.isOn() === false,
    lastCheck: (bot) => inbox?.lastCheck?.(bot) ?? null,
    line: (ask) => askLine({ objects: store.objects, rows: store.rows }, ask),
    arm,
  });
}

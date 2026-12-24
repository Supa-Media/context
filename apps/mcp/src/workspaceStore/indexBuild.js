/**
 * A workspace object's two search indexes (`searchIndex.js` words, `meaningIndex.js` meaning) caught up on the
 * object's own alarm, not only behind a search (decided 2026-11-03, Dev's "every read under 0.1 s").
 *
 * Behind a search alone, an index first built in a workspace of 50,000 passages took dozens of searches to finish,
 * and every search before then asked Vectorize instead (about 350 ms). Here, once a build call or a search says
 * changes are still waiting, the object wakes `GAP_MS` later and builds again, until nothing waits. A note saved
 * while nobody searches is indexed the same way.
 *
 * Only in memory: an object that is evicted forgets that it was building, and the next search's build call, which
 * still runs behind every search, starts it again. A model that fails waits `BACKOFF_MS` before the next try, so a
 * Workers AI outage is not an alarm a second.
 *
 * The grep index (`grepIndex.js`) is caught up on the same alarm by a builder of its own, below.
 */

import { HOMES } from "./api.js";
import { doneQuery, dropChangeLog } from "./changeLog.js";
import { meteredSql } from "../observability/sqlMeter.js";

/** The wait between one alarm build and the next while changes are waiting. */
export const GAP_MS = 1_000;
/** The wait after a build that failed (the model, most likely). */
export const BACKOFF_MS = 60_000;

/**
 * @param {{rows: {home(): string}, search?: {catchUp(): number|null}, meaning?: {catchUp(): Promise<object|null>}}} store
 * @param {{now?: () => number}} [options]
 */
export function indexBuilder(store, { now = Date.now } = {}) {
  let wakeAt = null;

  const waitingOf = (answer) => {
    if (typeof answer === "number") return answer;
    if (answer && typeof answer === "object") return answer.busy === true ? 1 : Number(answer.waiting) || 0;
    return 0;
  };

  return {
    /** When the alarm should next build, or `null` with nothing waiting. */
    wake() {
      return wakeAt;
    },

    /** A build call answered (`ws.search.build`, `ws.meaning.build`): with changes still waiting, build on the alarm. */
    noted(answer) {
      if (answer?.failed === true) {
        wakeAt = now() + BACKOFF_MS;
        return;
      }
      if (waitingOf(answer) > 0 && wakeAt === null) wakeAt = now() + GAP_MS;
    },

    /** One build of each index, on the alarm. Never throws. */
    async run() {
      wakeAt = null;
      let home;
      try {
        home = store.rows.home();
      } catch {
        return;
      }
      if (home !== HOMES.OBJECT) return;
      const started = now();
      let words = 0;
      let meaning = 0;
      let failed = false;
      try {
        words = waitingOf(store.search?.catchUp());
      } catch {
        failed = true;
      }
      try {
        meaning = waitingOf(await store.meaning?.catchUp());
      } catch {
        failed = true;
      }
      const waiting = words + meaning;
      // Counts and a duration only: whether an index ever finishes is otherwise invisible in production.
      console.log(JSON.stringify({ event: "index_build", wordsWaiting: words, meaningWaiting: meaning, failed, ms: now() - started }));
      if (failed) wakeAt = now() + BACKOFF_MS;
      else if (waiting > 0) wakeAt = now() + GAP_MS;
    },
  };
}

/** Text and changed notes one slice of the grep index takes: about 20 ms of this object's one thread. */
export const GREP_SLICE = Object.freeze({ rows: 25, bytes: 48 * 1024 });
/**
 * Slices one alarm runs, and the time other calls get between two of them: long, because a large workspace's object is
 * already short of computing time and its first build can wait (about a quarter of an hour for 130 MB of notes).
 */
export const GREP_SLICES = 10;
export const GREP_PAUSE_MS = 150;
/** How long a save waits to be indexed: every save in that time is taken by the one alarm. */
export const GREP_SAVES_MS = 60_000;
/** Different notes saved that bring the alarm forward. A save is at most two log entries, and a grep reads 100 whole. */
export const GREP_SAVES = 20;
/** The longest wait between tries while the grep build keeps failing. */
export const GREP_BACKOFF_MAX_MS = 60 * 60_000;

const GREP_LOG = "ws_grep";
const cells = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** `CONTEXT_GREP_INDEX`: "on" (built, and grep answers from it), "build" (built only), anything else "off". */
export function grepIndexMode(env) {
  const asked = env?.CONTEXT_GREP_INDEX;
  return asked === "on" || asked === "build" ? asked : "off";
}

/**
 * "off" is a rollback: everything the grep index keeps is dropped, so saves cost what they did before it. The triggers
 * go first (they are what a save pays for), then the note of which layout is built, so an index switched on again after
 * a drop that stopped halfway starts from scratch. One look at the schema where there is nothing to drop.
 */
export function dropGrepIndex(sql) {
  const held = cells(sql.exec("SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'trigger') AND substr(name, 1, 8) = 'ws_grep_'"));
  if (held.length === 0) return false;
  dropChangeLog(sql, GREP_LOG);
  if (held.some(({ name }) => name === "ws_grep_meta")) sql.exec("DELETE FROM ws_grep_meta");
  // The word tables by what they are, never their shadow tables, which go with them.
  for (const { name, sql: made } of held) if (/^CREATE VIRTUAL TABLE/i.test(made ?? "")) sql.exec(`DROP TABLE IF EXISTS "${name}"`);
  sql.exec("DROP TABLE IF EXISTS ws_grep_notes");
  sql.exec("DROP TABLE IF EXISTS ws_grep_meta");
  return true;
}

/**
 * The grep index's own way to the object's SQL: a grep's statements are counted with the call that runs them
 * (`answering`), a build's apart, so what the index costs each save can be read on its own. A build pauses between
 * slices and other calls run then, so one shared meter would mix the two; a slice itself never waits.
 *
 * @param {{exec: Function}} answering the object's metered SQL
 * @param {{exec: Function}} raw the same SQL, not metered
 */
export function grepBuildSql(answering, raw) {
  const own = meteredSql(raw);
  const done = doneQuery(GREP_LOG);
  let building = false;
  let notes = 0;
  return {
    sql: {
      exec(query, ...binds) {
        if (!building) return answering.exec(query, ...binds);
        if (query === done) notes += 1;
        return own.sql.exec(query, ...binds);
      },
    },
    /** Runs one slice, synchronous, counted here. */
    counted(work) {
      building = true;
      try {
        return work();
      } finally {
        building = false;
      }
    },
    /** Rows read and written, and changed notes looked at, since the last take. */
    take() {
      const { read, written } = own.take();
      const taken = { notes, read, written };
      notes = 0;
      return taken;
    },
  };
}

/**
 * The grep index (`grepIndex.js`) caught up on the object's alarm, apart from words and meaning: its own wake, its own
 * back-off, its own cost.
 *
 * - **A first build starts with the first grep.** Until then nothing of the index exists, so a workspace nobody greps
 *   pays nothing, on open or on a save.
 * - **Saves after that** set one wake a minute out, brought forward once `GREP_SAVES` different notes wait, so a
 *   stream of saves is one build a minute and a burst never leaves a grep more than its 100 changes behind for long.
 * - **An evicted object** finds changes on the log the first time its alarm list asks, and goes on. Changed access
 *   rules leave nothing on the log, so the first grep an object answers always asks for one look.
 * - **Each slice is one transaction**: one that fails leaves the index as it was, and a fresh `grepIndex` takes over,
 *   since the failed one may remember tables that were rolled back.
 *
 * @param {{rows: {home(): string}, transact: Function, grepIndex: {catchUp(options: object): number|null}|null}} store
 * @param {{sql: {exec: Function}, meter: ReturnType<typeof grepBuildSql>, open: () => object, owed?: () => number, now?: () => number, pause?: (ms: number) => Promise<void>}} held
 *   `open` makes a fresh `grepIndex`; `owed` counts what the alarm sends first, so a write is never held behind a build.
 */
export function grepIndexBuilder(store, { sql, meter, open, owed = () => 0, now = Date.now, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  let wakeAt = null;
  let moved = false;
  let looked = false;
  let started = null;
  // Whether a build on this instance reached the end under the rules held now.
  let current = false;
  let failures = 0;
  let heldUntil = 0;
  const saves = new Set();

  const isStarted = () => (started ??= cells(sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ws_grep_meta'")).length > 0);
  const wakeBy = (at) => {
    const next = Math.max(at, heldUntil);
    if (wakeAt !== null && wakeAt <= next) return;
    wakeAt = next;
    moved = true;
  };

  // These run inside a save or a grep, which never fail for the index's sake.
  const quietly = (work) => (...args) => {
    try {
      work(...args);
    } catch {
      // The next save, grep or woken object asks again.
    }
  };

  return {
    /** When the alarm should next build, or `null` with nothing to do. */
    wake() {
      if (!looked) {
        looked = true;
        const logged = () => cells(sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", `${GREP_LOG}_dirty_keys`)).length > 0;
        // Tables with no log are a drop that stopped halfway: built again from scratch.
        const left = isStarted() && (!logged() || cells(sql.exec(`SELECT 1 FROM ${GREP_LOG}_dirty_rows UNION ALL SELECT 1 FROM ${GREP_LOG}_dirty_keys LIMIT 1`)).length > 0);
        if (left) wakeBy(now());
      }
      return wakeAt;
    },

    /** Whether the wake was brought forward since the last look: the alarm is then armed again. */
    moved() {
      const was = moved;
      moved = false;
      return was;
    },

    /** A grep was answered here: build soon, unless a build is planned or the index is up to date. */
    asked: quietly(() => {
      started = null;
      if (!current && store.rows.home() === HOMES.OBJECT) wakeBy(now() + GAP_MS);
    }),

    /** Notes saved, moved or removed (`names`, any text that tells them apart; `null` is all of them). */
    saved: quietly((names) => {
      if (names?.length === 0 || !isStarted()) return;
      for (const name of names ?? []) if (saves.size < GREP_SAVES) saves.add(name);
      wakeBy(now() + (names === null || saves.size >= GREP_SAVES ? GAP_MS : GREP_SAVES_MS));
    }),

    /** The access rules changed: the index answers nothing until it has read them. */
    rulesChanged: quietly(() => {
      if (!isStarted()) return;
      current = false;
      wakeBy(now() + GAP_MS);
    }),

    /** Some slices, on the alarm. Never throws; answers what they cost. */
    async run() {
      wakeAt = null;
      saves.clear();
      const begun = now();
      let slices = 0;
      let waiting = null;
      let failed = false;
      let reason;
      try {
        if (store.rows.home() !== HOMES.OBJECT) return { notes: 0, read: 0, written: 0 };
        current = true;
        const owedBefore = owed();
        do {
          if (slices > 0) {
            await pause(GREP_PAUSE_MS);
            // The alarm sends a write's mirror copy first, and is not run twice at once: leave the rest for the next.
            if (owed() > owedBefore) break;
          }
          waiting = meter.counted(() => store.transact(() => store.grepIndex.catchUp(GREP_SLICE)));
          slices += 1;
        } while (waiting > 0 && slices < GREP_SLICES);
        failures = 0;
        heldUntil = 0;
      } catch (error) {
        failed = true;
        reason = String(error?.name ?? "Error");
        heldUntil = now() + Math.min(GREP_BACKOFF_MAX_MS, BACKOFF_MS * 2 ** failures);
        failures += 1;
        store.grepIndex = open();
      }
      started = null;
      // `null` is no member rules held: nothing to build by, and the push that brings them asks again.
      if (failed || waiting !== 0) current = false;
      if (failed) {
        wakeAt = heldUntil;
      } else if (waiting > 0) wakeBy(now() + GAP_MS);
      moved = false;
      const cost = meter.take();
      // Counts and durations only. `ms` counts the pauses: an object's clock stands still while it computes.
      console.log(JSON.stringify({ event: "index_build", index: "grep", slices, notes: cost.notes, grepWaiting: waiting, rowsRead: cost.read, rowsWritten: cost.written, failed, ...(failed ? { reason } : {}), ms: now() - begun }));
      return cost;
    },
  };
}

/**
 * What Agent Mail shows of a bot Tex runs while it is on a person's message (docs/decisions/note-mail-signs.md): that it
 * was read, "Working" with its time and a step, and "Stopped". Tex keeps no sign of its own, but everything that happens
 * to a turn passes this object, so each part is written where it is heard:
 *
 *   - Tex took a message (`texBots.js` `giveToTex`): `taken`. The run whose grant Tex keeps is a turn; a message that came
 *     while one was going joins it, and is called read only when that turn is over.
 *   - The turn's run on a computer says a step (`machineRun.js` `routeMachineEvent`): `heard`.
 *   - Tex ends the run's grant (`tools/texBot.js`): `over`. Helpers the run started and that go on keep it standing as
 *     "Waiting on its helpers" (`texHelpers.js`), and a helper's wake takes the same threads up again.
 *   - Tex lost it (`texGiven.js`): `lost`.
 *
 * One row a run. Each says when it ends, so a Tex that went quiet leaves nothing standing. A row holds ids, a hash, a
 * thread's place and one of a fixed few words: never a line of mail, and never a tool's own words.
 */

import botDoing from "../../../../packages/shared/src/botDoing.cjs";
import { askOf, MAX_ASKS } from "../botRunner/askThreads.js";
import { markBotReads } from "./mailRows/botReads.js";
import { isNode } from "./nodeRuns.js";
import { helpersOf } from "./texHelpers.js";

const { WAITING, doingOf } = botDoing;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A turn with nothing heard of it: Tex gives one up at 12 minutes, and may read what came meanwhile in a second. */
export const TURN_KEPT_MS = 25 * MINUTE;
/** Helpers with nothing heard of them: one in our cloud says nothing here until it is over. */
export const HELPERS_KEPT_MS = 60 * MINUTE;

const SCHEMA = [
  // `state`: "turn", "helpers", "stopped", or "over" for a run whose end came before its start was heard.
  "CREATE TABLE IF NOT EXISTS ws_tex_signs (run TEXT PRIMARY KEY, bot_id TEXT NOT NULL, bot TEXT NOT NULL, state TEXT NOT NULL, began INTEGER NOT NULL, since INTEGER NOT NULL, until INTEGER NOT NULL, asks TEXT NOT NULL DEFAULT '[]', step TEXT)",
  "CREATE INDEX IF NOT EXISTS ws_tex_signs_bot ON ws_tex_signs (bot, state)",
  "CREATE INDEX IF NOT EXISTS ws_tex_signs_began ON ws_tex_signs (began)",
];
const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const same = (a, b) => a.noteId === b.noteId && a.thread === b.thread;
/** Both lists, each thread once, the newest kept; one still to be marked read stays so. */
const joined = (one, more) => [...one.filter((each) => !more.some((other) => same(each, other))), ...more.map((each) => ({ ...each, ...(each.unread || one.some((other) => same(each, other) && other.unread) ? { unread: true } : {}) }))].slice(-MAX_ASKS);
const without = (list, gone) => list.filter((each) => !gone.some((other) => same(each, other)));

/** The id of the note at `path`, by its key, or null: a moved note's sign goes with it. */
export const noteIdAt = (rows, path) => NOTE_KEY.exec(rows.byPath(path)?.storageKey ?? "")?.[1] ?? null;

/** @param {{sql: any, rows: any, botStates?: any}} store the workspace object's store */
export function texSigns(store, { now = Date.now } = {}) {
  const { sql, rows } = store;
  for (const statement of SCHEMA) sql.exec(statement);
  const read = (row) => ({ ...row, asks: JSON.parse(row.asks) });
  const rowOf = (run) => all(sql.exec("SELECT * FROM ws_tex_signs WHERE run = ?", run)).map(read)[0] ?? null;
  const rowsOf = (bot, state) => all(sql.exec("SELECT * FROM ws_tex_signs WHERE bot = ? AND state = ? AND until > ? ORDER BY began DESC, rowid DESC", bot, state, now())).map(read);
  const save = ({ run, bot_id: botId, bot, state, began, since, until, asks, step = null }) =>
    sql.exec("INSERT INTO ws_tex_signs (run, bot_id, bot, state, began, since, until, asks, step) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (run) DO UPDATE SET state = excluded.state, since = excluded.since, until = excluded.until, asks = excluded.asks, step = excluded.step", run, botId, bot, state, began, since, until, JSON.stringify(asks), step);
  const drop = (run) => sql.exec("DELETE FROM ws_tex_signs WHERE run = ?", run);
  const tell = (bot) => store.botStates?.signMoved?.(bot);
  /** The threads people wait in, of a message as it was handed over and those that went with it. */
  const asksOf = (json) => {
    const { others = [], ...first } = JSON.parse(json) ?? {};
    return joined([], [first, ...others].flatMap((message) => {
      const ask = askOf(message);
      const noteId = ask === null ? null : noteIdAt(rows, ask.note);
      return noteId === null ? [] : [{ noteId, thread: ask.thread }];
    }));
  };
  const markRead = (bot, asks, through) => {
    for (const { noteId, thread } of asks) markBotReads(store, bot, noteId, [{ thread, through }], now());
  };
  /** Threads a run takes up are no longer the ones an earlier run stopped on. */
  const taking = (bot, asks) => {
    for (const row of rowsOf(bot, "stopped")) {
      const left = without(row.asks, asks);
      if (left.length === 0) drop(row.run);
      else if (left.length < row.asks.length) save({ ...row, asks: left });
    }
  };
  /** Runs that wait for helpers which now belong to another run, or to none: their threads go to the turn going now. */
  const settleWaits = (bot) => {
    const turn = rowsOf(bot, "turn")[0] ?? null;
    for (const row of rowsOf(bot, "helpers")) {
      if (helpersOf(store).goingOf(row.bot_id, row.run)) continue;
      drop(row.run);
      if (turn !== null) {
        turn.asks = joined(row.asks, turn.asks);
        turn.since = Math.min(turn.since, row.since);
        save(turn);
      }
    }
  };

  return {
    /** Tex took what `given` holds. `keeps`: it is a turn of its own; otherwise it joins the one going. */
    taken(run, given, keeps) {
      const at = now();
      sql.exec("DELETE FROM ws_tex_signs WHERE began <= ? AND until <= ?", at - DAY, at);
      const mine = asksOf(given.message);
      if (keeps) {
        if (rowOf(run) !== null) return;
        const before = given.again === null ? null : rowOf(given.again);
        const asks = joined(before?.asks ?? [], mine);
        if (before !== null) drop(before.run);
        taking(given.bot, asks);
        save({ run, bot_id: given.bot_id, bot: given.bot, state: "turn", began: at, since: before?.since ?? at, until: at + TURN_KEPT_MS, asks });
        markRead(given.bot, mine, given.at);
      } else {
        const turn = rowsOf(given.bot, "turn")[0];
        if (turn === undefined) return;
        taking(given.bot, mine);
        save({ ...turn, asks: joined(turn.asks, mine.map((each) => ({ ...each, unread: true }))), until: at + TURN_KEPT_MS });
      }
      tell(given.bot);
    },

    /** A run's grant ended the way a turn that is over ends it. */
    over(run, given) {
      const at = now();
      const row = rowOf(run);
      if (row === null) {
        if (given.state === "given") save({ run, bot_id: given.bot_id, bot: given.bot, state: "over", began: at, since: at, until: at, asks: [] });
        return;
      }
      if (row.state !== "turn") return;
      markRead(row.bot, row.asks.filter((each) => each.unread), at);
      const asks = row.asks.map(({ noteId, thread }) => ({ noteId, thread }));
      // A wake that found a turn going is read in that one.
      const earlier = rowsOf(row.bot, "turn").find((each) => each.run !== run && each.began <= row.began);
      if (earlier !== undefined) {
        save({ ...earlier, asks: joined(asks, earlier.asks) });
        drop(run);
      } else if (helpersOf(store).goingOf(row.bot_id, run)) save({ ...row, state: "helpers", asks, step: WAITING, until: at + HELPERS_KEPT_MS });
      else drop(run);
      settleWaits(row.bot);
      tell(row.bot);
    },

    /** Tex lost this hand-over. `stopped`: nobody will take it up again by itself, so its threads say so. */
    lost(run, given, stopped) {
      const at = now();
      const row = rowOf(run);
      const own = asksOf(given.message);
      // A wake brings no thread of its own: its row has those of the run whose helper it was.
      const mine = own.length > 0 ? own : (row?.asks ?? []).map(({ noteId, thread }) => ({ noteId, thread }));
      const on = row?.state === "turn" ? row : (rowsOf(given.bot, "turn")[0] ?? null);
      if (on !== null) {
        const left = without(on.asks, mine);
        if (left.length === 0 && on.run === run) drop(run);
        else save({ ...on, asks: left });
      }
      if (stopped && mine.length > 0) save({ run: `${run}:stopped`, bot_id: given.bot_id, bot: given.bot, state: "stopped", began: at, since: at, until: at + DAY, asks: mine });
      tell(given.bot);
    },

    /** Which run a helper belongs to changed, or it is over. */
    helpers(bot) {
      settleWaits(bot);
      tell(bot);
    },

    /** A helper of `run` brought its bot back, on the grant `next`: the same threads, counted from the same start. */
    woken(run, given, next) {
      const at = now();
      const before = rowOf(run);
      save({ run: next, bot_id: given.bot_id, bot: given.bot, state: "turn", began: at, since: before?.since ?? at, until: at + TURN_KEPT_MS, asks: before?.asks ?? [] });
      settleWaits(given.bot);
      tell(given.bot);
    },

    /** Word of a bot's own turn, or of a helper of its, from a computer. Written only where it says something new. */
    heard(run, event) {
      if (!isNode(run?.kind) || typeof run.bot !== "string") return;
      const at = now();
      const turn = run.turn !== undefined && run.turn !== null;
      const kept = turn ? TURN_KEPT_MS : HELPERS_KEPT_MS;
      let moved = false;
      for (const row of turn ? rowsOf(run.bot, "turn").slice(0, 1) : rowsOf(run.bot, "helpers")) {
        const { tool, action } = event.step ?? {};
        // A turn's thread tools are shown to it among Context's own.
        const step = !turn ? row.step : event.kind === "step" ? (doingOf(tool, action) ?? (tool === "context" ? doingOf("threads", action) : null)) : event.kind === "result" ? null : row.step;
        if (step === row.step && row.until - at > kept / 2) continue;
        save({ ...row, step, until: at + kept });
        moved = true;
      }
      if (moved) tell(run.bot);
    },

    /** `{until, work}` for a bot at work or stopped: each entry with the note it is in, for the reader's judge. */
    of(bot) {
      const going = [...rowsOf(bot, "turn"), ...rowsOf(bot, "helpers")];
      const work = [];
      for (const { state, since, until, step, asks } of [...going, ...rowsOf(bot, "stopped")]) {
        for (const ask of asks) if (!work.some((each) => same(each.ask, ask))) work.push({ ask, how: state === "stopped" ? "stopped" : "run", since, until, ...(step === null ? {} : { step }) });
      }
      return { until: going.length === 0 ? null : Math.max(...going.map((row) => row.until)), work: work.map(({ ask, ...rest }) => ({ noteId: ask.noteId, thread: `${ask.noteId}:${ask.thread}`, ...rest })) };
    },
  };
}

/** The one of this object's store. */
export const signsOf = (store) => (store.texSigns ??= texSigns(store));

/**
 * A project nobody moves goes up to its holder's manager (SUPA-473; Seyi, 2026-12-25, to the rules "always one assignee,
 * and an offline bot's project moves to its manager" and a time limit on handoffs). Three ways a held project stands
 * still, each a row here until the project's note is next saved:
 *
 *   - **offline**: its holder has not checked in for `LIMIT_MS`, and the project was passed or saved that long ago too.
 *   - **left**: the hourly look woke its holder twice and it left the project as it was (`workWake.js` comes to rest).
 *   - **bounced**: it went back and forth between the same two bots `BOUNCES` times in a day.
 *
 * While the row stands, the manager holds the project in every work list (`ownedProjects.js`), with why as its `ask:`,
 * and the one named waits on it. The note is not written: the manager names the next holder there, or saves it to give
 * it back, and that save ends the row. The manager is read from the org chart, the same for every seat: the bot in the
 * seat above, or for a person's seat their executive assistant (their card's `delegate:`), so a person is never given a
 * project. The climb goes on past a bot that is offline, an empty seat, and a person whose assistant is Tex or nobody. A
 * bot in several seats is tried from each. With no bot above any of them the project stays where it is.
 *
 * Two hours: of 1 to 8 tried in `pnpm sim:handoffs`, it is the longest that costs a project under an hour more than the
 * shortest does, and it hands the manager half as many too early. What it keeps: note ids, bot names, codes and times.
 * Never a word of a note.
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import { cardsIn } from "./asks/looks.js";
import { propsOf } from "./commentReach.js";
import { seatsFromNotes } from "./orgChart.js";
import { botNamed } from "./projectHandoff.js";
import { delegateOfPrincipal } from "./principals.js";
import { isResting } from "./projectSteps.js";

const { mailJoinName } = areaBots;

export const LIMIT_MS = 2 * 60 * 60 * 1000;
/** Passes between the same two bots within `BOUNCE_MS`: three times there and back. */
export const BOUNCES = 6;
export const BOUNCE_MS = 24 * 60 * 60 * 1000;
/** How often the held projects are looked over. */
export const LOOK_MS = 15 * 60 * 1000;
/** Seats climbed, at most. */
const MAX_CLIMB = 8;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_project_raised (note_id TEXT PRIMARY KEY, holder TEXT NOT NULL, manager TEXT NOT NULL, why TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ws_project_passes (note_id TEXT NOT NULL, pair TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_project_passes_note ON ws_project_passes (note_id, at)",
  "CREATE INDEX IF NOT EXISTS ws_project_passes_at ON ws_project_passes (at)",
];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** What the manager is asked, in place of the project's own `ask:`. */
export function raisedAsk({ holder, why }) {
  const what = {
    offline: `${holder} holds this and has not checked in for over 2 hours.`,
    left: `${holder} holds this, was started for it twice and left it as it was.`,
    bounced: `This went back and forth ${BOUNCES / 2} times today, last to ${holder}.`,
  }[why];
  return `${what} Get it moving: set assignee and ask to whoever should do it next, or do it yourself.`;
}

/**
 * `{saved, left, raisedNow, wake, run}` over the object's SQL.
 *
 * @param {any} sql
 * @param {{held: () => {noteId: string, holder: string, path: string, at: number}[], savedAt: (noteId: string) => number, active: (path: string) => boolean, isBot: (name: string) => boolean, lastCheck: (bot: string) => number | null,
 *   seats: () => any[], seatBot: (seat: any) => string | null, soon?: (bot: string) => void, enabled?: () => boolean, arm?: () => void, now?: () => number}} deps
 *   `held`: every named holder and since when (`projectHolders.js`). `savedAt`: when the project's note last changed.
 *   `active`: whether the project is being worked on, not put off. `seatBot`: the bot that answers for a seat, or null
 */
export function projectLimits(sql, { held, savedAt, active, isBot, lastCheck, seats, seatBot, soon = () => {}, enabled = () => true, arm = () => {}, now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  let lookAt = null;
  const standing = () => new Map(all(sql.exec("SELECT * FROM ws_project_raised")).map((row) => [row.note_id, row])); // full-scan-ok: only projects standing still now

  /** Never checked in counts as online, so a doubt never moves a project. */
  const offline = (bot, at) => {
    const checked = lastCheck(bot);
    return Number.isFinite(checked) && checked !== null && at - checked > LIMIT_MS;
  };

  /** The bot answering for the nearest seat above one of `bot`'s that has another bot online, or null. */
  function above(bot, at) {
    const chart = seats();
    for (const own of chart.filter((seat) => seat.kind === "bot" && seat.actor && mailJoinName(seat.actor) === bot)) {
      let seat = own;
      for (let i = 0; i < MAX_CLIMB; i += 1) {
        seat = chart.find((each) => each.id === seat.parent);
        if (!seat) break;
        const found = seatBot(seat);
        if (found !== null && found !== bot && !offline(found, at)) return found;
      }
    }
    return null;
  }

  /** Whether nobody passed the project on or saved its note for `LIMIT_MS`. */
  const still = ({ noteId, path, at: passed }, at) => at - Math.max(passed, savedAt(noteId)) > LIMIT_MS && active(path);

  function raise(noteId, holder, why, at) {
    const manager = above(holder, at);
    if (manager === null) return false;
    sql.exec("INSERT INTO ws_project_raised (note_id, holder, manager, why, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(note_id) DO UPDATE SET holder = excluded.holder, manager = excluded.manager, why = excluded.why, at = excluded.at", noteId, holder, manager, why, at);
    console.log(JSON.stringify({ event: "project_raised", noteId, holder, manager, why }));
    soon(manager);
    return true;
  }

  return {
    /** A project's note was saved, and `change` is its holder's (`projectHolders.js` `saved`), or null for the same one. */
    saved(noteId, change) {
      if (!enabled()) return;
      const at = now();
      sql.exec("DELETE FROM ws_project_raised WHERE note_id = ?", noteId);
      arm();
      if (!change?.from || !change.to || !isBot(change.from) || !isBot(change.to)) return;
      const pair = [change.from, change.to].sort().join(" ");
      sql.exec("DELETE FROM ws_project_passes WHERE at < ?", at - BOUNCE_MS);
      sql.exec("INSERT INTO ws_project_passes (note_id, pair, at) VALUES (?, ?, ?)", noteId, pair, at);
      const { count } = all(sql.exec("SELECT COUNT(*) AS count FROM ws_project_passes WHERE note_id = ? AND pair = ?", noteId, pair))[0];
      if (Number(count) < BOUNCES) return;
      // Counted from nothing again once the manager has it, or its next pass would come straight back.
      if (raise(noteId, change.to, "bounced", at)) sql.exec("DELETE FROM ws_project_passes WHERE note_id = ?", noteId);
    },
    /** `bot` came to rest after two tries that moved nothing: what it left of `paths`, the projects it could have moved, goes up. */
    left(bot, paths) {
      if (!enabled()) return;
      const at = now();
      for (const each of held()) if (each.holder === bot && paths.includes(each.path) && still(each, at)) raise(each.noteId, bot, "left", at);
    },
    /** Read once for a whole list: `(noteId, holder)` to `{to, ask}` while that project went up from `holder`, else null. */
    raisedNow() {
      const rows = enabled() ? standing() : new Map();
      return (noteId, holder) => {
        const row = rows.get(noteId);
        return row === undefined || row.holder !== holder ? null : { to: row.manager, ask: raisedAsk(row) };
      };
    },
    /** When the held projects are next looked over, or null when no bot holds one. */
    wake(at = now()) {
      return enabled() && held().some(({ holder }) => isBot(holder)) ? lookAt ?? at : null;
    },
    /** Raises what an offline bot holds, and moves on a raised one whose manager went offline as well. */
    run(at = now()) {
      if (!enabled()) return;
      lookAt = at + LOOK_MS;
      const raised = standing();
      for (const each of held()) {
        const { noteId, holder } = each;
        const row = raised.get(noteId);
        if (row?.holder === holder) {
          if (at - Number(row.at) > LIMIT_MS && offline(row.manager, at)) raise(noteId, holder, row.why, at);
        } else if (isBot(holder) && offline(holder, at) && still(each, at)) raise(noteId, holder, "offline", at);
      }
    },
  };
}

/** The workspace object's own wiring (`workspaceStore.js`); on and off with handoffs (`projectHandoff.js`). */
export function projectLimitsHere(store, { arm }) {
  const { sql } = store;
  const bot = (name) => botNamed(name, { bots: store.areaRoutines?.bots });
  return projectLimits(sql, {
    held: () => store.projectHolders.held(),
    savedAt: (noteId) => Number(store.rows.byNoteId(noteId)?.at ?? 0),
    active: (path) => {
      const status = propsOf(store.facts, path)?.status;
      return typeof status === "string" && !isResting(status);
    },
    isBot: (name) => bot(name) !== null,
    lastCheck: (name) => store.areaRoutines?.inbox?.lastCheck?.(name) ?? null,
    seats: () => seatsFromNotes(sql),
    seatBot: ({ kind, actor, handle }) => {
      if (kind === "bot") return actor ? bot(actor) : null;
      const cards = handle ? cardsIn(store) : null;
      return cards === null ? null : delegateOfPrincipal(cards, handle);
    },
    soon: (name) => store.workWake?.soon(name),
    enabled: () => store.projectHandoff === true,
    arm,
  });
}

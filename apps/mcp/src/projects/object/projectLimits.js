/**
 * A project nobody moves goes up its ladder (`projectLadder.js`): to its owner, else its area's, else the org lead
 * (SUPA-473; Seyi, 2026-12-25, to the rules "always one assignee, and an offline bot's project moves to its manager" and
 * a time limit on handoffs). The ways a held project stands still, each a row here until its note is next saved:
 *
 *   - **offline**: its holder has not checked in for `LIMIT_MS`, and the project was passed or saved that long ago too.
 *   - **left**: the hourly look woke its holder twice and it left the project as it was (`workWake.js` comes to rest).
 *   - **away**: its holder is no bot here (a person, a Claude project's thread, a name that is nobody), or a bot that
 *     never checked in, and nothing in the project's folder was saved for `AWAY_MS`. Whether they are on it can only be
 *     read from what they save, so one they work on stays theirs.
 *   - **answered**: its holder is a person and the ask it made of them is settled (`assigneeRoutes.js`): the next step
 *     is a bot's again.
 *   - **cant**: its holder wrote `cant:` in the project's page, with why (SUPA-493): that is their answer, and it goes back
 *     to whoever asked them, the bot that passed it to them, at once.
 *   - **bounced**: it went back and forth between the same two bots `BOUNCES` times in a day.
 *
 * While the row stands, the manager holds the project in every work list (`ownedProjects.js`), with why as its `ask:`,
 * and the one named waits on it. The note is not written: the manager names the next holder there, or saves it to give
 * it back, and that save ends the row. The manager is the first bot up the ladder that is online and is not the one that
 * left it, nor either of two that passed it between them. A manager that goes offline or leaves it twice as well passes
 * it on up. With no such bot the project stays where it is. One only waiting to be assigned or started moves when its
 * holder is offline or away, never because it was left: a full list is no reason to hand it to the next owner.
 *
 * What a person holds goes to the bot that passed it to them first, which asked and so follows up, and only then up the
 * ladder.
 *
 * Two hours: of 1 to 8 tried in `pnpm sim:handoffs`, it is the longest that costs a project under an hour more than the
 * shortest does, and it hands the manager half as many too early. What it keeps: note ids, bot names, codes and times.
 * Never a word of a note.
 */

import { assigneeAnswer } from "./assigneeRoutes.js";
import { propsOf } from "../../workspaceStore/commentReach.js";
import { shortWords } from "../../workspaceStore/shortWords.js";
import { botNamed } from "./projectHandoff.js";

export const LIMIT_MS = 2 * 60 * 60 * 1000;
/** How long nothing may be saved in a project whose holder never checks in here. */
export const AWAY_MS = 24 * 60 * 60 * 1000;
/** Passes between the same two bots within `BOUNCE_MS`: three times there and back. */
export const BOUNCES = 6;
export const BOUNCE_MS = 24 * 60 * 60 * 1000;
/** How often the held projects are looked over. */
export const LOOK_MS = 15 * 60 * 1000;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_project_raised (note_id TEXT PRIMARY KEY, holder TEXT NOT NULL, manager TEXT NOT NULL, why TEXT NOT NULL, at INTEGER NOT NULL)",
  // What a holder said they can't do: the words are kept with who said them, so a line left behind says nothing of the next one.
  "CREATE TABLE IF NOT EXISTS ws_project_cant (note_id TEXT PRIMARY KEY, holder TEXT NOT NULL, words TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ws_project_passes (note_id TEXT NOT NULL, pair TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_project_passes_note ON ws_project_passes (note_id, at)",
  "CREATE INDEX IF NOT EXISTS ws_project_passes_at ON ws_project_passes (at)",
];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** What the manager is asked, in place of the project's own `ask:`. */
export function raisedAsk({ holder, why }, reason = null) {
  if (why === "cant") return `${holder} can't do this${reason === null ? "" : `: "${reason}"`}. Set assignee to the bot that will carry it to the end and ask to its first step, or drop the project, and take the cant line out.`;
  if (why === "answered") return `${holder} settled what this waited on${reason === null ? "" : `: "${reason}"`}. Take it on: set assignee to yourself, or to the bot that will carry it to the end, and ask to the next step.`;
  const what = {
    offline: `${holder} holds this and has not checked in for over 2 hours.`,
    left: `${holder} holds this, was started for it twice and left it as it was.`,
    away: `${holder} holds this, does not check in here, and nothing in its folder was saved for a day.`,
    bounced: `This went back and forth ${BOUNCES / 2} times today, last to ${holder}.`,
  }[why];
  if (why === "away") return `${what} Find out if they are still on it. If so, save its about.md, which gives it back. If not, set assignee to the bot that will carry it to the end and ask to what it does first.`;
  return `${what} Get it moving: set assignee to the bot that will carry it to the end, or yourself, and ask to what it does first.`;
}

/**
 * `{saved, left, raisedNow, wake, run}` over the object's SQL.
 *
 * @param {any} sql
 * @param {{holderAt?: (noteId: string) => string | null, held: () => {noteId: string, holder: string, path: string, triage?: boolean, waiting?: boolean}[], passedAt?: (noteId: string) => number, passedBy?: (noteId: string) => string | null, answered?: (noteId: string, since: number) => {reason: string | null} | null, savedAt: (noteId: string) => number, touchedAt?: (path: string) => number, isBot: (name: string) => boolean, lastCheck: (bot: string) => number | null,
 *   ladder: (noteId: string) => string[], soon?: (bot: string) => void, manned?: () => boolean, enabled?: () => boolean, arm?: () => void, now?: () => number}} deps
 *   `holderAt`: who a project's `assignee:` line names, as `held` names them. `held`: every project that is somebody's turn (`projectStalls.js`). `passedAt`: when its holder got it.
 *   `passedBy`: the last bot before its holder. `answered`: how the ask it made of a person was settled since then, or null.
 *   `savedAt`: when the project's note last changed, `touchedAt` when anything in its folder did.
 *   `manned`: whether any bot ever checked in here. With none there is nobody to hand a project to, so no alarm is set.
 *   `ladder`: the bots above the project's assignee, lowest first (`projectLadder.js`)
 */
export function projectLimits(sql, { held, holderAt = () => null, passedAt = () => 0, passedBy = () => null, answered = () => null, savedAt, touchedAt = () => 0, isBot, lastCheck, ladder, soon = () => {}, manned = () => true, enabled = () => true, arm = () => {}, now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  let lookAt = null;
  // Nothing was held at the last look, so none is due until a project is saved.
  let idle = false;
  const standing = () => new Map(all(sql.exec("SELECT * FROM ws_project_raised")).map((row) => [row.note_id, row])); // full-scan-ok: only projects standing still now

  /** Never checked in counts as online, so a doubt never moves a project. */
  const offline = (bot, at) => {
    const checked = lastCheck(bot);
    return Number.isFinite(checked) && checked !== null && at - checked > LIMIT_MS;
  };

  /** Whether nobody passed the project on or saved its note for `LIMIT_MS`. */
  const still = ({ noteId }, at) => at - Math.max(passedAt(noteId), savedAt(noteId)) > LIMIT_MS;

  const since = (noteId) => Math.max(passedAt(noteId), savedAt(noteId));

  /** The bots a project goes to from `holder`, first first: what a person holds, or anyone can't do, goes back to the one that passed it. */
  function above(noteId, holder, why) {
    const passer = isBot(holder) && why !== "cant" ? null : passedBy(noteId);
    return passer !== null && isBot(passer) ? [...new Set([passer, ...ladder(noteId)])] : ladder(noteId);
  }

  /** Why a project its holder has not moved goes up now, or null while it stays. */
  function standsStill(each, at) {
    if (!isBot(each.holder) && answered(each.noteId, since(each.noteId)) !== null) return "answered";
    if (!still(each, at)) return null;
    if (isBot(each.holder) && lastCheck(each.holder) !== null) return offline(each.holder, at) ? "offline" : null;
    return at - Math.max(passedAt(each.noteId), savedAt(each.noteId), touchedAt(each.path)) > AWAY_MS ? "away" : null;
  }

  /** To the first bot up its ladder that is online and is none of `not`, or nowhere. `past`: only those above that one. */
  function raise(noteId, holder, why, at, not = [holder], past = null) {
    const up = above(noteId, holder, why);
    const manager = up.slice(up.indexOf(past) + 1).find((bot) => !not.includes(bot) && !offline(bot, at));
    if (manager === undefined) return false;
    sql.exec("INSERT INTO ws_project_raised (note_id, holder, manager, why, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(note_id) DO UPDATE SET holder = excluded.holder, manager = excluded.manager, why = excluded.why, at = excluded.at", noteId, holder, manager, why, at);
    console.log(JSON.stringify({ event: "project_raised", noteId, holder, manager, why }));
    soon(manager);
    return true;
  }

  const cantOf = (noteId) => all(sql.exec("SELECT holder, words FROM ws_project_cant WHERE note_id = ?", noteId))[0] ?? null;

  /** What the `cant:` line says now: new words, or the same ones of the one who said them, are its holder's answer. */
  function cantSaved(noteId, words) {
    const holder = holderAt(noteId);
    const kept = cantOf(noteId);
    if (words === "" || holder === null) return void (kept !== null && words === "" && sql.exec("DELETE FROM ws_project_cant WHERE note_id = ?", noteId));
    if (kept !== null && kept.words === words && kept.holder !== holder) return;
    sql.exec("INSERT INTO ws_project_cant (note_id, holder, words) VALUES (?, ?, ?) ON CONFLICT(note_id) DO UPDATE SET holder = excluded.holder, words = excluded.words", noteId, holder, words);
    raise(noteId, holder, "cant", now());
  }

  return {
    /**
     * A project's note was saved: `change` is its holder's (`projectHolders.js` `saved`), or null for the same one, and
     * `cant` its `cant:` line.
     */
    saved(noteId, change, cant = null) {
      if (!enabled()) return;
      const at = now();
      sql.exec("DELETE FROM ws_project_raised WHERE note_id = ?", noteId);
      idle = false;
      arm();
      cantSaved(noteId, typeof cant === "string" ? shortWords(cant, 200) : "");
      if (!change?.from || !change.to || !isBot(change.from) || !isBot(change.to)) return;
      const pair = [change.from, change.to].sort().join(" ");
      sql.exec("DELETE FROM ws_project_passes WHERE at < ?", at - BOUNCE_MS);
      sql.exec("INSERT INTO ws_project_passes (note_id, pair, at) VALUES (?, ?, ?)", noteId, pair, at);
      const { count } = all(sql.exec("SELECT COUNT(*) AS count FROM ws_project_passes WHERE note_id = ? AND pair = ?", noteId, pair))[0];
      if (Number(count) < BOUNCES) return;
      // Counted from nothing again once the manager has it, or its next pass would come straight back.
      if (raise(noteId, change.to, "bounced", at, [change.from, change.to])) sql.exec("DELETE FROM ws_project_passes WHERE note_id = ?", noteId);
    },
    /** `bot` came to rest after two tries that moved nothing: what it left of `paths`, the projects it could have moved, goes up. */
    left(bot, paths) {
      if (!enabled()) return;
      const at = now();
      const raised = standing();
      for (const each of held()) {
        if (!paths.includes(each.path) || each.triage || each.waiting || !still(each, at)) continue;
        const row = raised.get(each.noteId);
        // One that went up to this bot and was left there too goes on to the next one up.
        if (row?.holder === each.holder) {
          if (row.manager === bot && at - Number(row.at) > LIMIT_MS) raise(each.noteId, each.holder, row.why, at, [each.holder, bot], bot);
        } else if (each.holder === bot) raise(each.noteId, bot, "left", at);
      }
    },
    /** Read once for a whole list: `(noteId, holder)` to `{to, ask}` while that project went up from `holder`, else null. */
    raisedNow() {
      const rows = enabled() ? standing() : new Map();
      return (noteId, holder) => {
        const row = rows.get(noteId);
        return row === undefined || row.holder !== holder ? null : { to: row.manager, ask: raisedAsk(row, row.why === "answered" ? answered(noteId, since(noteId))?.reason ?? null : row.why === "cant" ? cantOf(noteId)?.words ?? null : null) };
      };
    },
    /** When the held projects are next looked over, or null when there were none at the last look. */
    wake(at = now()) {
      return enabled() && manned() && !idle ? lookAt ?? at : null;
    },
    /** Raises what an offline or away holder has, and moves on a raised one whose manager went offline as well. */
    run(at = now()) {
      if (!enabled()) return;
      lookAt = at + LOOK_MS;
      const raised = standing();
      const every = held();
      idle = every.length === 0;
      for (const each of every) {
        const { noteId, holder } = each;
        const row = raised.get(noteId);
        if (row?.holder === holder) {
          if (at - Number(row.at) > LIMIT_MS && offline(row.manager, at)) raise(noteId, holder, row.why, at);
          continue;
        }
        // Said while nobody up its ladder was online: it goes up as soon as somebody is.
        const why = cantOf(noteId)?.holder === holder ? "cant" : standsStill(each, at);
        if (why !== null) raise(noteId, holder, why, at);
      }
    },
  };
}

/** The workspace object's own wiring (`workspaceStore.js`); on and off with handoffs (`projectHandoff.js`). */
export function projectLimitsHere(store, { arm }) {
  const { sql } = store;
  const bot = (name) => botNamed(name, { bots: store.areaRoutines?.bots });
  return projectLimits(sql, {
    held: () => store.projectStalls?.held() ?? [],
    manned: () => (store.areaRoutines?.inbox?.checks().length ?? 0) > 0,
    holderAt: (noteId) => store.projectHolders.holder(noteId),
    passedAt: (noteId) => store.projectHolders.since(noteId),
    passedBy: (noteId) => store.projectHolders.passedBy(noteId),
    answered: (noteId, since) => assigneeAnswer(sql, noteId, since),
    savedAt: (noteId) => Number(store.rows.byNoteId(noteId)?.at ?? 0),
    touchedAt: (path) => store.projectStalls?.touchedAt(path) ?? 0,
    isBot: (name) => bot(name) !== null,
    lastCheck: (name) => store.areaRoutines?.inbox?.lastCheck?.(name) ?? null,
    ladder: (noteId) => {
      const path = store.rows.byNoteId(noteId)?.path;
      return path === undefined ? [] : store.projectLadder(propsOf(store.facts, path), path);
    },
    soon: (name) => store.workWake?.soon(name),
    enabled: () => store.projectHandoff === true,
    arm,
  });
}

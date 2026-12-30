/**
 * A finished project goes back to whoever asked for it (SUPA-493, `docs/decisions/note-mail-four-messages.md`): marking
 * it finished is its holder's Answer, and it waits with its asker until they accept it or send it back. It used to
 * leave every list the moment its holder said so, so nobody saw what they had asked for come back.
 *
 *   - **The asker** is the first name on the project's `owner:` line, a bot or a person here. A project its own owner
 *     finished waits for nobody, nor does one the person who asked marked finished in the app themselves.
 *   - **A bot** has it in its work list, to accept by writing `accepted:` in the project's `about.md`, or to send back
 *     by setting its status and `ask:` again.
 *   - **A person** has it in Needs you, as an answer to accept (`mailRows/asks.js`).
 *   - **Settled** by an `accepted:` line that was not there when it was finished, by the status going back, or by Accept.
 *
 * Only the finished project is accepted: its steps go to the ones who review them, and the next one starts at once.
 * Nothing waits on this but the asker's own look. What it keeps: note ids, names, the status word and the time.
 */

import { handlesKept } from "./mailRows/sameChat.js";
import { fourMessagesHere } from "./mailRows/switch.js";
import { shortWords } from "./shortWords.js";
import { obligations } from "./obligations.js";
import { seatsFromNotes } from "./orgChart.js";
import { namesIn } from "./lineNames.js";
import { isFinished } from "./ownedProjects.js";
import { botNamed, reachedPerson } from "./projectHandoff.js";

/** The thread of a person's ask to accept a finished project, as `assignee` is the one of a project given to them. */
export const FINISHED = "finished";
/** Finished projects one check-in lists at most: the ones waiting longest. */
const MAX_SHOWN = 10;

const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_project_finishes (note_id TEXT PRIMARY KEY, finished_by TEXT NOT NULL, asker TEXT NOT NULL, status TEXT NOT NULL, accepted TEXT NOT NULL, at INTEGER NOT NULL)";
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const said = (value) => (Array.isArray(value) ? value.join(", ") : value === null || value === undefined ? "" : String(value)).trim();
const made = new WeakSet();

function prepare(sql) {
  if (made.has(sql)) return;
  sql.exec(SCHEMA);
  made.add(sql);
}

/** How the project whose `about.md` is `noteId` was finished, `{by, status, at}`, while its asker has not settled it; else null. */
export function finishOf(sql, noteId) {
  prepare(sql);
  const row = all(sql.exec("SELECT finished_by, status, at FROM ws_project_finishes WHERE note_id = ?", noteId))[0];
  return row === undefined ? null : { by: row.finished_by, status: row.status, at: Number(row.at) };
}

/** What the bot that asked for it is told. */
export const finishedAsk = (by, status) =>
  `${by} marked this ${shortWords(status, 60)}, and you asked for it. Look at what was made. If it is what you asked for, add accepted: with your name to its about.md. If not, set status back to in progress, assignee to ${by} and ask to what is missing.`;

/**
 * `{saved, rowsFor}` over the object's SQL.
 *
 * @param {any} sql
 * @param {{pathOf: (noteId: string) => string | null, askerOf: (owner: unknown) => string | null, accountOf?: (handle: string) => string | null,
 *   soon?: (bot: string) => void, enabled?: () => boolean, now?: () => number}} deps
 *   `askerOf`: the bot (its mail name) or person (`@handle`) an `owner:` line names first, or null.
 */
export function projectFinished(sql, { pathOf, askerOf, accountOf = () => null, soon = () => {}, enabled = () => true, now = Date.now }) {
  prepare(sql);
  const isPerson = (asker) => asker.startsWith("@");

  function settled(noteId, asker) {
    sql.exec("DELETE FROM ws_project_finishes WHERE note_id = ?", noteId);
    if (isPerson(asker)) obligations(sql).receipt({ source: "comment", noteId, thread: FINISHED, by: "note", kind: "resolve", at: now() });
  }

  return {
    /**
     * A project's note was saved: `change` is its holder's (`projectHolders.js` `saved`), `props` its front matter, and
     * `hand` the account of a person who saved it in the app, or null.
     */
    saved(noteId, change, props, hand = null) {
      if (!enabled() || props === null) return;
      const status = said(props.status);
      const accepted = said(props.accepted);
      if (change?.finished === true && change.from) {
        const asker = askerOf(props.owner);
        if (asker === null || asker === change.from || asker === `@${change.from}`) return;
        if (isPerson(asker) && hand !== null && accountOf(asker) === hand) return;
        const at = now();
        sql.exec("INSERT INTO ws_project_finishes (note_id, finished_by, asker, status, accepted, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(note_id) DO UPDATE SET finished_by = excluded.finished_by, asker = excluded.asker, status = excluded.status, accepted = excluded.accepted, at = excluded.at", noteId, change.from, asker, status, accepted, at);
        if (isPerson(asker)) obligations(sql).open({ source: "comment", noteId, thread: FINISHED, owedBy: asker, at });
        else soon(asker);
        console.log(JSON.stringify({ event: "project_finished", noteId, person: isPerson(asker) }));
        return;
      }
      const row = all(sql.exec("SELECT asker, accepted FROM ws_project_finishes WHERE note_id = ?", noteId))[0];
      if (row !== undefined && (!isFinished(props.status) || (accepted !== "" && accepted !== row.accepted))) settled(noteId, row.asker);
    },
    /** What waits for `bot` to accept, as projects of its work list. */
    rowsFor(bot, sees) {
      if (!enabled()) return [];
      return all(sql.exec("SELECT * FROM ws_project_finishes WHERE asker = ? ORDER BY at", bot)) // full-scan-ok: only finished projects nobody accepted yet
        .flatMap(({ note_id: noteId, finished_by: by, status, at }) => {
          const path = pathOf(noteId);
          return path === null || !sees(path) ? [] : [{ path, status: "waiting for you to accept it", priority: null, role: "asked for it", due: null, step: null, since: Number(at), holds: true, ask: finishedAsk(by, status), workKey: [path, "accept", Number(at)] }];
        })
        .slice(0, MAX_SHOWN);
    },
  };
}

/** The workspace object's own wiring (`workspaceStore.js`); on with the four messages and project handoffs. */
export function projectFinishedHere(store) {
  const { sql } = store;
  const seats = () => seatsFromNotes(sql);
  return projectFinished(sql, {
    pathOf: (noteId) => store.rows.byNoteId(noteId)?.path ?? null,
    askerOf: (owner) => {
      const [name] = namesIn(owner);
      return name === undefined ? null : botNamed(name, { bots: store.areaRoutines?.bots, seats }) ?? reachedPerson(store, name, seats);
    },
    accountOf: (handle) => handlesKept(sql).find((each) => each.handle === handle)?.account ?? null,
    soon: (bot) => store.workWake?.soon(bot),
    enabled: () => store.projectHandoff === true && fourMessagesHere(sql),
  });
}

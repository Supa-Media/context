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

import { namesIn, shortWords } from "../../shared/src/plainWords.cjs";
import { isFinished } from "../rules/ownedProjects.js";
import { finishedAsk } from "../rules/standingStill.js";
import { askLater } from "./askLater.js";
import { FINISHED, prepareFinishes } from "./projectAsks.js";
import { botNamed, reachedPerson } from "./projectHandoff.js";

/** Finished projects one check-in lists at most: the ones waiting longest. */
const MAX_SHOWN = 10;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const said = (value) => (Array.isArray(value) ? value.join(", ") : value === null || value === undefined ? "" : String(value)).trim();

/**
 * `{saved, rowsFor}` over the object's SQL.
 *
 * @param {any} db
 * @param {{pathOf: (noteId: string) => string | null, askerOf: (owner: unknown) => string | null, accountOf?: (handle: string) => string | null,
 *   soon?: (bot: string) => void, enabled?: () => boolean, isOn?: () => boolean, now?: () => number}} deps
 *   `askerOf`: the bot (its mail name) or person (`@handle`) an `owner:` line names first, or null.
 */
export function projectFinished(db, { pathOf, askerOf, accountOf = () => null, soon = () => {}, enabled = () => true, isOn = () => true, now = Date.now }) {
  prepareFinishes(db);
  const later = askLater(db, FINISHED);
  const isPerson = (asker) => asker.startsWith("@");

  function settled(noteId, asker) {
    db.exec("DELETE FROM ws_project_finishes WHERE note_id = ?", noteId);
    if (isPerson(asker)) db.asks().receipt({ source: "comment", noteId, thread: FINISHED, by: "note", kind: "resolve", at: now() });
  }

  function ask(noteId, asker, at) {
    if (isPerson(asker)) db.asks().open({ source: "comment", noteId, thread: FINISHED, owedBy: asker, at });
    else soon(asker);
  }

  return {
    /** Projects was turned off: a person asked to accept a project is let go, and asked again by `askAgain`. */
    letGo() {
      // full-scan-ok: only finished projects nobody accepted yet
      for (const { note_id: noteId } of all(db.exec("SELECT note_id FROM ws_project_finishes WHERE asker LIKE '@%'")))
        if (db.asks().receipt({ source: "comment", noteId, thread: FINISHED, by: "note", kind: "resolve", at: now() }).length > 0) later.add(noteId);
    },
    /** Projects is on again. */
    askAgain() {
      for (const noteId of later.take()) {
        const row = all(db.exec("SELECT asker FROM ws_project_finishes WHERE note_id = ?", noteId))[0];
        if (row !== undefined && enabled()) ask(noteId, row.asker, now());
      }
    },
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
        db.exec("INSERT INTO ws_project_finishes (note_id, finished_by, asker, status, accepted, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(note_id) DO UPDATE SET finished_by = excluded.finished_by, asker = excluded.asker, status = excluded.status, accepted = excluded.accepted, at = excluded.at", noteId, change.from, asker, status, accepted, at);
        if (isOn()) ask(noteId, asker, at);
        else later.add(noteId);
        console.log(JSON.stringify({ event: "project_finished", noteId, person: isPerson(asker) }));
        return;
      }
      const row = all(db.exec("SELECT asker, accepted FROM ws_project_finishes WHERE note_id = ?", noteId))[0];
      if (row !== undefined && (!isFinished(props.status) || (accepted !== "" && accepted !== row.accepted))) settled(noteId, row.asker);
    },
    /** What waits for `bot` to accept, as projects of its work list. */
    rowsFor(bot, sees) {
      if (!enabled() || !isOn()) return [];
      return all(db.exec("SELECT * FROM ws_project_finishes WHERE asker = ? ORDER BY at", bot)) // full-scan-ok: only finished projects nobody accepted yet
        .flatMap(({ note_id: noteId, finished_by: by, status, at }) => {
          const path = pathOf(noteId);
          return path === null || !sees(path) ? [] : [{ path, status: "waiting for you to accept it", priority: null, role: "asked for it", due: null, step: null, since: Number(at), holds: true, ask: finishedAsk(by, status), workKey: [path, "accept", Number(at)] }];
        })
        .slice(0, MAX_SHOWN);
    },
  };
}

/** Projects' own wiring (`projectObject.js`); on with the four messages and project handoffs. */
export function projectFinishedHere(app) {
  const { db } = app;
  const seats = () => db.seats();
  return projectFinished(db, {
    pathOf: (noteId) => app.rows.byNoteId(noteId)?.path ?? null,
    askerOf: (owner) => {
      const [name] = namesIn(owner);
      return name === undefined ? null : botNamed(name, { bots: app.bots(), seats }) ?? reachedPerson(app, name, seats);
    },
    accountOf: (handle) => db.people().find((each) => each.handle === handle)?.account ?? null,
    soon: (bot) => app.soon(bot),
    isOn: app.isOn,
    enabled: () => app.projectHandoff === true && db.fourMessages(),
  });
}

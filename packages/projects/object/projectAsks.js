/**
 * The asks Projects keeps on its notes (`apps/mcp/src/apps/objectAsks.js`): a project given to a person (`assigneeRoutes.js`), a
 * finished one its asker has not accepted (`projectFinished.js`) and a lifecycle step (`lifecycleAsks.js`). Mail reads
 * this, so it loads nothing that reads mail.
 */

import { queuedStep } from "./ownSteps.js";
import { lastRequest } from "./stepsAnswered.js";
import { shortWords } from "../../shared/src/plainWords.cjs";

/** The thread of a person's ask to accept a finished project, as `assignee` is the one of a project given to them. */
export const FINISHED = "finished";

const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_project_finishes (note_id TEXT PRIMARY KEY, finished_by TEXT NOT NULL, asker TEXT NOT NULL, status TEXT NOT NULL, accepted TEXT NOT NULL, at INTEGER NOT NULL)";
const made = new WeakSet();

export function prepareFinishes(db) {
  if (made.has(db)) return;
  db.exec(SCHEMA);
  made.add(db);
}

/** How the project whose `about.md` is `noteId` was finished, `{by, status, at}`, while its asker has not settled it; else null. */
export function finishOf(db, noteId) {
  prepareFinishes(db);
  const row = db.exec("SELECT finished_by, status, at FROM ws_project_finishes WHERE note_id = ?", noteId).toArray()[0];
  return row === undefined ? null : { by: row.finished_by, status: row.status, at: Number(row.at) };
}

export const projectAsks = Object.freeze({
  id: "projects",
  threads: {
    // A project given to a person says what they are asked, its `ask:` line (SUPA-473).
    assignee: {
      says({ props }) {
        const project = props();
        return project === null ? null : { ask: project.ask, expects: project.expects };
      },
    },
    // A project they asked for, marked finished: theirs to accept.
    [FINISHED]: {
      accepts: true,
      says({ db }, row) {
        const finish = finishOf(db, row.note_id);
        return finish === null ? null : { answer: { by: finish.by, said: `marked it ${shortWords(finish.status, 60)}` } };
      },
    },
    "lifecycle:": {
      kept: true,
      says({ db, app }, row) {
        const step = app()?.lifecycleAsks ? app().lifecycleAsks.request(row) : lastRequest(db, row);
        return step === null ? null : { request: step.topic, expects: step.expects };
      },
      queued: queuedStep,
    },
  },
});

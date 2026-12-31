/**
 * What `seat_check` is handed to work with (`packages/projects/seatCheck.js`): one caller's own reads and saves, the
 * seat and its mail, and Context's one step that records a verdict (`approvals/recordAnswer.js`).
 *
 * Every read and save goes through the caller's own access, and the mail is never seen by more people than the project's
 * sheet and front note are (`mailTier`).
 */
import projectMail from "../../../../../packages/shared/src/projectMail.cjs";
import { writerActor } from "../../live/activityBot.js";
import { effectiveVisibility } from "../../privacy/engine.js";
import { parseRead } from "../../tools/notes/comment.js";
import { toolReadNote } from "../../tools/notes/read.js";
import { answeredSince, inWorkspace, lineOf, mailTier, runnerOf, seatOf, senderOf } from "../../tools/notes/seatSubagent.js";
import { readSheet } from "../../tools/notes/sheetRows.js";
import { toolWriteNote } from "../../tools/notes/write.js";
import { toolError, toolText } from "../../tools/results.js";
import { addMissingActivity } from "../lifecycleActivity.js";
import { lifecycleGraph } from "../graphSteps.js";
import { cellOf, FAILS_BEFORE_LEAD, graphReview, isSeatStep, readRun, RUN_COLUMN, writeRun } from "../seatSteps.js";
import { checkIdentity } from "./seatExecution.js";

const steps = Object.freeze({ cellOf, FAILS_BEFORE_LEAD, graphReview, isSeatStep, lifecycleGraph, readRun, RUN_COLUMN, writeRun });

/** `context` is an app call's (`apps/run.js`). `now` is a test's clock. */
export function seatCheckHost({ store, scope, rules, overrides, args, options = {}, recordAnswer, now = () => new Date().toISOString() }) {
  // Only this action decides a seat's step, and its saves say so (`projects/saveHooks.js`).
  const saving = { ...options.noteWrite, seatCheck: true };

  const over = (access) => ({
    steps,
    here: inWorkspace(access[0]),
    now,
    say: toolText,
    refuse: toolError,
    readSheet: (path) => readSheet(...access, path),
    seat: (slug, path) => seatOf(access, slug, path),
    runner: (path) => runnerOf(access[0], path, args.mailbox),
    mayMail: (project) => mailTier(access, project),
    identity: (...asked) => checkIdentity(access[0], ...asked),
    save: ({ path, content, etag, summary }) => toolWriteNote(...access, { path, content, expected_etag: etag, summary }, saving),
    record: (ask, plan) => recordAnswer(ask, (current, look) => plan(current, over(look)), { options: saving, now }),

    async answered({ folder, seat, run }) {
      const read = await toolReadNote(...access, projectMail.projectMailPath(folder));
      const body = read?.isError ? "" : (parseRead(read)?.body ?? "");
      const line = lineOf(body, senderOf(seat), run);
      return { line, newer: line !== undefined && answeredSince(body, senderOf(seat), line) };
    },

    finish({ path, text, step, eventId }) {
      const actor = writerActor(access[0], { path }).catch(() => null);
      return addMissingActivity(access, toolWriteNote, { path, text, id: step, eventId, visibility: effectiveVisibility(path, rules, overrides), actor })
        .then(() => "kept", (error) => (error?.code === "ACTIVITY_UNREADABLE" ? "unreadable" : "lost"));
    },
  });
  return over([store, scope, rules, overrides]);
}

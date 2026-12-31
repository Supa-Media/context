/**
 * What `seat_check` is handed to work with (`packages/projects/seatCheck.js`): one caller's own reads and saves, the
 * seat and its mail, and Context's one step that records a verdict (`approvals/recordAnswer.js`).
 *
 * Every read and save goes through the caller's own access, and the mail is never seen by more people than the project's
 * sheet and front note are (`mailTier`).
 */
import projectMail from "../../../../../packages/shared/src/projectMail.cjs";
import { notesAs } from "../../apps/callerNotes.js";
import { workspaceNotes } from "../../apps/workspaceNotes.js";
import { projectsApp } from "../../../../../packages/projects/manifest.js";
import { answeredSince, inWorkspace, lineOf, mailTier, runnerOf, seatOf, senderOf } from "../../tools/notes/seatSubagent.js";
import { addMissingActivity } from "../../../../../packages/projects/lifecycleActivity.js";
import { checkIdentity } from "./seatExecution.js";

/** `context` is an app call's (`apps/run.js`). `now` is a test's clock. */
export function seatCheckHost({ store, scope, rules, overrides, args, options = {}, recordAnswer, now = () => new Date().toISOString() }) {
  // Only this action decides a seat's step, and its saves say so (`projects/saveHooks.js`).
  const saving = { ...options.noteWrite, seatCheck: true };

  const over = (access) => {
    const [of, seenAs, folderRules, exact] = access;
    const notes = notesAs({ store: of, scope: seenAs, rules: folderRules, overrides: exact }, saving);
    return {
      here: inWorkspace(access[0]),
      now,
      say: notes.answer,
      refuse: notes.refuse,
      readSheet: notes.stored,
      seat: (slug, path) => seatOf(access, slug, path),
      runner: (path) => runnerOf(access[0], path, args.mailbox),
      mayMail: (project) => mailTier(access, project),
      identity: (...asked) => checkIdentity(access[0], ...asked),
      save: async ({ path, content, etag, summary }) => {
        const saved = await notes.save({ path, text: content, etag, summary });
        return saved.answer ?? notes.refuse(saved.problem);
      },
      record: (ask, plan) => recordAnswer(ask, (current, look) => plan(current, over(look)), { options: saving, now }),

      async answered({ folder, seat, run }) {
        const body = (await notes.read(projectMail.projectMailPath(folder)))?.text ?? "";
        const line = lineOf(body, senderOf(seat), run);
        return { line, newer: line !== undefined && answeredSince(body, senderOf(seat), line) };
      },

      finish({ path, text, step, eventId }) {
        const actor = workspaceNotes(of, projectsApp).actorAt(path);
        const visibility = ["team", "private"].find((tier) => notes.seenAlike([path], tier));
        return addMissingActivity(notesAs({ store: of, scope: seenAs, rules: folderRules, overrides: exact }), { path, text, id: step, eventId, visibility, actor })
          .then(() => "kept", (error) => (error?.code === "ACTIVITY_UNREADABLE" ? "unreadable" : "lost"));
      },
    };
  };
  return over([store, scope, rules, overrides]);
}

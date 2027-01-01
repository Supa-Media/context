/**
 * Forms in a workspace kept on a computer (`localWorkspace.js`): the ordinary form tools over `store/macStore.js`, and
 * what has to be said differently there.
 *
 * - The computer decides who may change the answers file, so answering takes edit access to it. In the cloud somebody who
 *   may only read the form can answer it; that needs a command of the computer's own and isn't built.
 * - Nobody is emailed about an answer: the cloud reads the answer back to write that mail, and keeps none of these.
 * - Answers are kept in a Markdown note. A `.csv` answers sheet is a file there, not a note.
 */
import { ACTIVITY_PATH } from "../../../../packages/shared/src/activity.cjs";
import { parseFormBlocks } from "../forms.js";
import { isCsvResponses } from "../forms/csvResponses.js";
import { normalizePath } from "../notes/paths.js";
import { overrideFor } from "../privacy/engine.js";
import { ensureFormResponseFiles } from "./forms/responses.js";
import { formNote, toolRetractSubmission, toolSubmitForm, toolUpdateSubmission, toolVoteForm } from "./forms/tools.js";
import { toolError } from "./results.js";

const CHANGES = {
  submit_form: toolSubmitForm, update_submission: toolUpdateSubmission, retract_submission: toolRetractSubmission, vote_form: toolVoteForm,
};

export const answerForm = (name, ...args) => CHANGES[name](...args);

/** Why a note with this text is not saved, or null. */
export function formProblem(markdown) {
  const broken = parseFormBlocks(markdown).find((block) => block.error);
  return broken === undefined ? null : `the form block at line ${broken.line} is not valid: ${broken.error}. Fix it or remove it; a note is not saved with a form that cannot be used.`;
}

/** Why a computer can't keep a form's answers where it says, or null. */
function wrongPlace(config) {
  if (isCsvResponses(config)) return "on a computer its answers need a .md note, not a .csv";
  return normalizePath(config.responses) === ACTIVITY_PATH ? `${ACTIVITY_PATH} is Context's own; name another note` : null;
}

export function newForm(args) {
  const form = formNote(args);
  if (form.refusal) return form;
  const wrong = wrongPlace(form.config);
  return wrong === null ? form : { refusal: toolError(`that form can't be made: ${wrong}. Nothing was written.`) };
}

/** Makes the answers file of each form in a note just saved, and says what came of each. Never throws. */
export async function formLines(store, rules, overrides, markdown, path) {
  const blocks = parseFormBlocks(markdown);
  const lines = [];
  for (const block of blocks) {
    const { config } = block;
    const not = (why) => lines.push(`form not collecting yet: ${why}`);
    const wrong = wrongPlace(config);
    if (wrong !== null) {
      not(`${config.id} (${wrong})`);
      continue;
    }
    try {
      const { created, occupied } = await ensureFormResponseFiles(store, "private", rules, overrides, [block], path);
      for (const made of created) lines.push(`response file created: ${made} (${overrideFor(overrides, made)}). Only people who can edit it can answer the form.`);
      occupied.forEach(not);
      // Neither made nor there to be read: the name is taken, by something this person may not open or since a moment ago.
      if (created.length + occupied.length === 0 && await store.head(normalizePath(config.responses)) === null) {
        not(`${config.id} → ${config.responses} (that name is taken; name another note)`);
      }
    } catch {
      not(`${config.id} → ${config.responses} (it couldn't be made or read; the note was saved, so save it again to retry)`);
    }
  }
  if (blocks.some(({ config }) => config.notify)) lines.push("Nobody is emailed about answers in a workspace kept on a computer.");
  return lines;
}

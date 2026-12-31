/**
 * Forms in a workspace kept on a computer (`localWorkspace.js`): the ordinary form tools over `store/macStore.js`, and
 * what has to be said differently there.
 *
 * - The computer decides who may change the answers file, so answering takes edit access to it. In the cloud somebody who
 *   may only read the form can answer it; that needs a command of the computer's own and isn't built.
 * - Nobody is emailed about an answer: the cloud reads the answer back to write that mail, and keeps none of these.
 * - Answers are kept in a Markdown note. A `.csv` answers sheet is a file there, not a note.
 */
import { parseFormBlocks } from "../forms.js";
import { isCsvResponses } from "../forms/csvResponses.js";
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

export function newForm(args) {
  const form = formNote(args);
  if (form.refusal) return form;
  return isCsvResponses(form.config) ? { refusal: toolError("a form on a computer keeps its answers in a Markdown note: pass responses as a path ending in .md") } : form;
}

/** Makes the answers file of each form in a note just saved, and says what came of it. Never throws. */
export async function formLines(store, rules, overrides, markdown, path) {
  const blocks = parseFormBlocks(markdown);
  if (blocks.length === 0) return [];
  const [sheets, notes] = [blocks.filter((block) => isCsvResponses(block.config)), blocks.filter((block) => !isCsvResponses(block.config))];
  const lines = sheets.map(({ config }) => `form not collecting yet: ${config.id} (its answers go to a .csv, and on a computer they need a .md note)`);
  try {
    const { created, occupied } = await ensureFormResponseFiles(store, "private", rules, overrides, notes, path);
    lines.push(...created.map((made) => `response file created: ${made} (${overrideFor(overrides, made)}). Only people who can edit it can answer the form.`));
    lines.push(...occupied.map((detail) => `form not collecting yet: ${detail}`));
  } catch {
    lines.push("form not collecting yet: its answers file couldn't be made or read. The note was saved; save it again to retry.");
  }
  if (blocks.some(({ config }) => config.notify)) lines.push("Nobody is emailed about answers in a workspace kept on a computer.");
  return lines;
}

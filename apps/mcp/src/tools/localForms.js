/**
 * Forms in a workspace kept on a computer (`localWorkspace.js`): the ordinary form tools over `store/macStore.js`, and
 * what has to be said differently there.
 *
 * - Whoever may read a form may answer it, as in the cloud. Where they can't edit the answers file, the computer reads
 *   and saves it for the gateway by the form itself (`answersFor`), and they are told nothing of what is in it.
 * - Nobody is emailed about an answer: the cloud reads the answer back to write that mail, and keeps none of these.
 * - Answers are kept in a Markdown note. A `.csv` answers sheet is a file there, not a note.
 */
import { ACTIVITY_PATH } from "../../../../packages/shared/src/activity.cjs";
import { parseFormBlocks, parseResponsesFile, renderResponsesFile } from "../forms.js";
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

/** Any row's token: a tier nobody asking here holds, so the file counts as closed to them and as not theirs to edit. */
const CLOSED = "@#answers-closed";

/**
 * Whether saving by `config` writes back every line of `text`. A form is a note, and anybody can write one that names the
 * same answers with other fields, or with votes off: its save would drop what others answered, in a file neither they nor
 * whoever answers can look into. A form whose fields only grew loses nothing.
 */
function keepsAll(text, config) {
  const parsed = parseResponsesFile(text, config);
  // The form tools have the words for a file that can't be read.
  if (parsed.error) return true;
  const plain = (held) => held.split("\n").map((line) => line.replace(/\s+/g, " ").replace(/-{3,}/g, "---").trim()).filter(Boolean);
  const left = new Map();
  for (const line of plain(renderResponsesFile(config, parsed.responses))) left.set(line, (left.get(line) ?? 0) + 1);
  return plain(text).every((line) => {
    const count = left.get(line) ?? 0;
    left.set(line, count - 1);
    return count > 0;
  });
}

/**
 * Readies `store` for somebody who may open `form` and is not the computer's own owner: each answers file it names that
 * they can't edit is read and saved by the form's own say. What they may do there is judged by the form tools at the team
 * tier, as for anybody in the cloud who can't open the file: every fault in it has one answer.
 */
export async function answersFor(mac, store, overrides, form) {
  const text = (await (await store.get(form.path))?.text()) ?? "";
  overrides.set(form.path, "team");
  /** @type {Map<string, object[]>} each closed answers file, by every form here that names it */
  const closed = new Map();
  for (const { config } of parseFormBlocks(text)) {
    const path = config === undefined ? null : normalizePath(config.responses);
    if (path === null || path === form.path || isCsvResponses(config)) continue;
    const editable = (await mac.find(path))?.editable === true;
    overrides.set(path, editable ? "team" : CLOSED);
    if (!editable) closed.set(path, [...(closed.get(path) ?? []), config]);
  }
  const { get, put } = store;
  const kept = async (command) => {
    try {
      return await mac.answers({ form: form.id, ...command });
    } catch (error) {
      if (["not_found", "conflict"].includes(error?.code)) return null;
      store.failure ??= error;
      throw error;
    }
  };
  store.get = async (key) => {
    if (!closed.has(key)) return await get(key);
    const held = await kept({ op: "answers_read", path: key });
    return held === null || !closed.get(key).every((config) => keepsAll(held.markdown, config)) ? null : { etag: `${held.id}-${held.version}`, text: async () => held.markdown };
  };
  store.put = async (key, value, options = {}) => {
    if (!closed.has(key)) return await put(key, value, options);
    const expected = Number(/-(\d+)$/.exec(options.onlyIf?.etagMatches ?? "")?.[1]);
    const saved = await kept({ op: "answers_save", path: key, expected, markdown: value });
    if (saved === null) return null;
    store.landed = { path: key, etag: `${saved.id}-${saved.version}` };
    return { etag: store.landed.etag };
  };
}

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
      for (const made of created) lines.push(`response file created: ${made} (${overrideFor(overrides, made)}). Anybody who can read the form can answer it, once the computer that keeps it has the newest Context app.`);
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

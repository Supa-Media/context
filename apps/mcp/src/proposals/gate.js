/**
 * Where an agent's write to a project becomes a proposal (`fieldProposals.js`): decided here, by the gateway, never
 * by the model and never by an argument the caller passes.
 *
 * A save made through the write tools (`tools/notes/write.js`, which every agent's write reaches: AI clients, Tex,
 * the app's own assistant, a routine) holds a change to `priority`, `owner`, `status` or `area` when all of these are
 * true:
 *
 *  - the note already exists, under the workspace's projects folder (`projects/`, or the folder that does the
 *    projects job here);
 *  - the person the agent acts for has `projects.agent-proposals` on (`flags.cjs`; the actor carries their flags);
 *  - the change is to one of those four fields.
 *
 * Every other field, every other folder, a new note, and every person's own save (the app saves through
 * `/files/write` and the control plane, never through here) land as they did. The held fields are put back to the
 * values the note had before anything is stored, so the note is unchanged until a person approves, and the rest of the
 * save is written as asked.
 */

import { noteProperties, setNoteProperty } from "../lists.js";
import { factJobs } from "../tree/facts.js";
import { isEncryptedNote } from "../encryption.js";
import { frontMatterBlock } from "../notes/format.js";
import { PROPOSED_FIELDS } from "./fieldProposals.js";

export const PROPOSALS_FLAG = "projects.agent-proposals";
const DEFAULT_PROJECTS = "projects";

/** Whether the acting person has proposals on: their flags ride on the actor (`texContract/identity.cjs`). */
export function proposalsOn(actor) {
  return Array.isArray(actor?.flags) && actor.flags.includes(PROPOSALS_FLAG);
}

/** The folders whose notes are projects here: `projects/` always, and the folder doing the projects job if another. */
async function projectRoots(store) {
  const roots = new Set([DEFAULT_PROJECTS]);
  const jobs = await factJobs(store).catch(() => null);
  const job = jobs?.jobs?.projects;
  if (typeof job === "string" && job !== "") roots.add(job.replace(/\/+$/, ""));
  return [...roots];
}

/** Whether `path` is under one of `roots`, compared without case: `Projects/x.md` is the projects folder's too. */
function underRoots(path, roots) {
  const lower = path.toLowerCase();
  return roots.some((root) => lower.startsWith(`${root.toLowerCase()}/`));
}

/** A property's value as one comparable string: a list's words joined, none as null. */
function valueOf(properties, field) {
  if (!Object.hasOwn(properties, field)) return null;
  const value = properties[field];
  if (Array.isArray(value)) return value.length === 0 ? null : value.map(String);
  const text = String(value ?? "").trim();
  return text === "" ? null : text;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The save as it may land now, and the field changes to hold.
 *
 * `{ content, held: [{ field, value, from }] }`, where `content` is `next` with every held field put back to its
 * stored value; `held` is empty when nothing is held (and `content` is `next` unchanged). `{ refusal }` when a held
 * field cannot be put back exactly, so nothing is written rather than a field slipping through.
 */
export async function holdProjectFields(store, path, storedBody, next) {
  const none = { content: next, held: [] };
  if (!proposalsOn(store?.actor)) return none;
  if (typeof storedBody !== "string" || typeof next !== "string") return none;
  // A sealed note's front matter is not readable here, so nothing in it is compared (`docs/decisions/encryption.md`).
  if (isEncryptedNote(storedBody) || isEncryptedNote(next)) return none;
  if (!underRoots(path, await projectRoots(store))) return none;
  const before = noteProperties(storedBody);
  const after = noteProperties(next);
  const held = [];
  let content = next;
  for (const field of PROPOSED_FIELDS) {
    const from = valueOf(before, field);
    const value = valueOf(after, field);
    if (same(from, value)) continue;
    const put = setNoteProperty(content, field, from);
    if ("error" in put) {
      return { refusal: `nothing was written: ${field} on a project waits for a person to approve, and this save's ${field} line could not be set aside (${put.error}). Save it again with ${field} as it was.` };
    }
    content = put.text;
    held.push({ field, value, from });
  }
  return held.length === 0 ? none : { content, held };
}

/**
 * Whether a save with its held fields put back would store what is there already: the same properties and the same
 * text after the front matter. A held field put back may be quoted differently from the line it replaced, so the
 * bytes are not compared; when nothing else changed, nothing is written.
 */
export function sameAsStored(storedBody, content) {
  if (typeof storedBody !== "string" || typeof content !== "string") return false;
  if (storedBody === content) return true;
  const rest = (text) => text.slice(frontMatterBlock(text).length);
  return rest(storedBody) === rest(content) && JSON.stringify(noteProperties(storedBody)) === JSON.stringify(noteProperties(content));
}

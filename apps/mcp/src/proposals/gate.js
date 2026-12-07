/**
 * Where an agent's write to a project becomes a proposal (`fieldProposals.js`): decided here, by the gateway, never
 * by the model and never by an argument the caller passes.
 *
 * A save made through the write tools (`tools/notes/write.js`, which every agent's write reaches: AI clients, Tex,
 * the app's own assistant, a routine; Tex's left out below) holds a change to `priority`, `owner`, `status` or `area` when all of these are
 * true:
 *
 *  - the note already exists and is a project's own note in the workspace's projects folder (`projects/`, or the
 *    folder that does the projects job here): a single-file project directly in it, or a project folder's front note
 *    (`about.md`, `overview.md`, `index.md`, `README.md`); a task inside a project is not held;
 *  - the agent is not a Tex turn (`TEX_CLIENTS`): on for every other agent and every person since the launch
 *    (Dev2, 2026-12-07: every Context change ships on for everyone; only Tex changes need a careful release, so a
 *    Tex turn's save lands as it did until that release);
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
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { FRONT_NOTES } from "../lists/grammar.js";
import { PROPOSED_FIELDS } from "./fieldProposals.js";
import { nameSays } from "../../../../packages/shared/src/texShared/folderJobInfo.cjs";
import { TEX_CLIENTS } from "../search/quality.js";

// Both usual names, so a failed read of the folder jobs fails closed for either layout.
const DEFAULT_PROJECTS = ["projects", "1-projects"];

/**
 * Whether this actor's project changes are held: every agent's, since `projects.agent-proposals` launched to everyone
 * (2026-12-07), except a Tex turn's, which keeps landing until a Tex release of its own. An actor with no client
 * (the gateway's own jobs) is no agent: nothing held, as before the launch.
 */
export function proposalsOn(actor) {
  const clientId = actor !== null && typeof actor === "object" ? actor.clientId : null;
  return typeof clientId === "string" && clientId !== "" && !TEX_CLIENTS.has(clientId);
}

/**
 * The folders whose notes are projects here: `projects/` and `1-projects/` always, and the folder doing the projects
 * job if another — with `known` false when the facts could not say which folder that is (the store serves no facts,
 * the read threw, or the answer was not `served: true`).
 *
 * `known` is the difference between "this is not a project" and "nobody could tell". The two usual names fail closed
 * on their own; every other layout the job answer covers is the job answer's alone.
 */
async function projectRoots(store) {
  const roots = new Set(DEFAULT_PROJECTS);
  const jobs = await factJobs(store).catch(() => null);
  const job = jobs?.jobs?.projects;
  if (typeof job === "string" && job !== "") roots.add(job.replace(/\/+$/, ""));
  return { roots: [...roots], known: jobs !== null };
}

/**
 * The folders this path's own name claims the projects job for, read as the job is claimed in the first place
 * (`folderJobInfo` `nameSays`: a leading number stripped, the job's few synonyms, and every job but the archive
 * allowed to be nested). Used only where the facts could not answer, so the fallback agrees with the job answer
 * rather than approximating it: `2-projects/`, `Active projects/` and a nested `work/projects/` are judged as they
 * would be with the answer in hand, and a folder whose name claims nothing is still no project's.
 */
function rootsNamingProjects(path) {
  const parts = path.split("/");
  const roots = [];
  for (let at = 0; at < parts.length - 1; at += 1) {
    if (nameSays(parts[at])?.job === "projects") roots.push(parts.slice(0, at + 1).join("/"));
  }
  return roots;
}

const FRONT = new Set(FRONT_NOTES.map((name) => name.toLowerCase()));

/**
 * Whether `path` is a project's own note under one of `roots`, compared without case: a single-file project
 * directly in the root (`projects/menu.md`), or a front note (`FRONT_NOTES`) of a project folder directly in it
 * (`projects/menu/about.md`). A task or any other note deeper in a project is not the project, so its status lands.
 */
export function isProjectNote(path, roots) {
  const lower = path.toLowerCase();
  return roots.some((root) => {
    const prefix = `${root.toLowerCase()}/`;
    if (!lower.startsWith(prefix)) return false;
    const parts = lower.slice(prefix.length).split("/");
    if (parts.length === 1) return isNotePath(parts[0]) && !FRONT.has(parts[0]);
    return parts.length === 2 && FRONT.has(parts[1]);
  });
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
  // Where the facts could not name the projects folder, the folders' own names stand in (`rootsNamingProjects`).
  const { roots, known } = await projectRoots(store);
  if (!isProjectNote(path, known ? roots : [...roots, ...rootsNamingProjects(path)])) return none;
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
  // Keys compared in one order: a held field put back after a deletion may sit lower in the block than it did.
  const props = (text) => JSON.stringify(Object.entries(noteProperties(text)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return rest(storedBody) === rest(content) && props(storedBody) === props(content);
}

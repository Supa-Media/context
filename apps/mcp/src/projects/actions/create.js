/**
 * `write { action: "open_project", args: { slug, title, priority, builder, owner?, area?, status?, goal? } }`
 * (projects/project-tracking-gate): opens a tracked project in one call.
 *
 * Every new workstream starts as a `@supa` project so every bot and person in the org sees it (Seyi, 2026-12-17).
 * Writing `projects/<slug>/about.md` by hand meant knowing the path, the front-matter fields and the exact status
 * words, so bots tracked work in private lists instead. This builds that front note from the fields and saves it
 * through `toolWriteNote`, the normal note-write pipeline, so the project gets its `SUPA-NNN` id and its
 * `lifecycle.csv` exactly as a hand-written project does.
 *
 * It never overwrites: a project already at `projects/<slug>/about.md` (or the single note `projects/<slug>.md`) is
 * answered with its path and id, and nothing is written. A single-note project archived earlier is answered the same.
 */

import { toolError, toolText } from "../../tools/results.js";
import { toolWriteNote } from "../../tools/notes/write.js";
import { noteProperties } from "../../../../../packages/sdk/properties.js";
import { isResting } from "../../../../../packages/projects/rules/projectTimeline.js";
import { takenInTree } from "../../tree/names.js";
import { canSee } from "../../privacy/engine.js";
import { hasNoInbox } from "../assigneeInbox.js";
import { FRONT_NOTES } from "../../../../../packages/shared/src/frontNotes.cjs";
import {
  readOpenProject as readFields, projectAboutNote as aboutNote, projectPaths,
} from "../../../../../packages/projects/create.js";
export { DEFAULT_STATUS, PRIORITIES, frontMatterValue } from "../../../../../packages/projects/create.js";

export const readOpenProject = args => readFields(args, FRONT_NOTES);
export const projectAboutNote = fields => aboutNote({ ...fields, held: (fields.held ?? true) && !isResting(fields.status) });

// A failed read after a confirmed save may omit the ID, but must never invite another write.
async function savedId(store, path) {
  try {
    const object = await store.get(path);
    return object ? idOf(await object.text()) : null;
  } catch {
    return null;
  }
}

function idOf(note) {
  const id = noteProperties(String(note ?? ""))?.id;
  return typeof id === "string" && id.trim() !== "" ? id.trim() : null;
}

export async function toolOpenProject(store, scope, rules, overrides, args, options = {}) {
  const read = readOpenProject(args?.open_project);
  if (read.error) return toolError(read.error);
  const { fields } = read;
  const { folder, path, candidates } = projectPaths(fields.slug, FRONT_NOTES);
  // Check the bounded set of names together, including alternate front notes.
  // The final write must still be conditional because the tree can lag a save.
  const unavailable = "Could not check for an existing project. Nothing was written. Try again.";
  let candidate;
  try {
    const { files } = await takenInTree(store, candidates);
    candidate = candidates.find(name => files.has(name));
  } catch {
    return toolError(unavailable);
  }
  if (candidate) {
    if (!canSee(candidate, scope, rules, overrides)) return toolError("Cannot open a project here.");
    let id;
    try {
      const object = await store.get(candidate);
      if (!object) return toolError(unavailable);
      id = idOf(await object.text());
    } catch {
      return toolError(unavailable);
    }
    return toolText(
      `already exists: ${candidate}${id ? ` (${id})` : ""}\nproject: ${folder}\n` +
        "Nothing was written: open_project never overwrites a project. Read it, and change it with write on that path.",
    );
  }
  const held = !(await hasNoInbox(store, fields.builder));
  const content = projectAboutNote({ ...fields, held });
  const result = await toolWriteNote(store, scope, rules, overrides, { path, content }, {
    ...options, guardShrink: true, mustCreate: true,
    alreadyExists: "conflict: the project was created while opening it. Read it before making changes.",
  });
  if (result?.isError) return result;
  const id = await savedId(store, path);
  const first = result?.content?.[0];
  const savedLines = typeof first?.text === "string" ? first.text.split("\n") : [];
  const head = savedLines[0] ?? `written: ${path}`;
  const rest = savedLines.slice(1);
  const lines = [
    `opened project: ${path}${id ? ` (${id})` : ""}`,
    `project: ${folder}${id ? ` · ${id}` : ""}`,
    `Link pull requests to it: put "${id ?? folder}" in the PR title or body.`,
    ...(held ? [] : [`No assignee was set: ${fields.builder} has no mailbox here, so its nearest owner is asked to assign it. Set assignee to the bot that will carry it on.`]),
    ...rest.filter((line) => !line.startsWith("written: ")),
  ];
  // Kept as a `written: <path>` first line so the app link is added exactly as for a save (`notes/appLink.js`).
  return { ...result, content: [{ ...first, text: [head, ...lines].join("\n") }, ...(result.content ?? []).slice(1)] };
}

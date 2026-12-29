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

import { toolError, toolText } from "../results.js";
import { toolWriteNote } from "./write.js";
import { noteProperties } from "../../lists/properties.js";
import { isResting } from "../../workspaceStore/projectSteps.js";
import { projectRootsOf } from "../../projects/projectIds.js";
import { hasNoInbox } from "../../projects/assigneeInbox.js";
import { FRONT_NOTES } from "../../lists/grammar.js";

/** A single-note project's suffix, built from the front note name so no extension is hard-coded here. */
const NOTE_SUFFIX = new RegExp(`${FRONT_NOTES[0].slice("about".length)}$`);

export const PRIORITIES = Object.freeze(["P0", "P1", "P2", "P3", "P4"]);
export const DEFAULT_STATUS = "in progress";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SLUG = 80;
const FIELDS = ["slug", "title", "priority", "builder", "owner", "area", "status", "goal"];

const text = (value) => (typeof value === "string" ? value.trim() : value === undefined || value === null ? "" : String(value).trim());
const oneLine = (value) => text(value).replace(/\s+/g, " ");

/** A front-matter value that reads back as written: plain where plain is safe, JSON-quoted otherwise. */
export function frontMatterValue(value) {
  const word = oneLine(value);
  if (/^[A-Za-z0-9@][A-Za-z0-9 ._@/+-]*$/.test(word) && !/:\s|\s#/.test(word)) return word;
  return JSON.stringify(word);
}

/** The call's fields, checked: `{ fields }` or `{ error }`. */
export function readOpenProject(args) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return { error: "open_project takes args { slug, title, priority, builder }." };
  const unknown = Object.keys(args).filter((key) => !FIELDS.includes(key) && !["context", "mailbox", "person_said"].includes(key));
  if (unknown.length) return { error: `open_project does not take ${unknown.join(", ")}: its args are ${FIELDS.join(", ")}.` };
  let slug = text(args.slug).toLowerCase();
  slug = slug.replace(/^projects\//, "");
  for (const front of FRONT_NOTES) if (slug.endsWith(`/${front}`)) slug = slug.slice(0, -front.length - 1);
  const noteSuffix = NOTE_SUFFIX.exec(slug)?.[0];
  if (noteSuffix && slug.length > noteSuffix.length) slug = slug.slice(0, -noteSuffix.length);
  if (!slug) return { error: "open_project needs a slug: the project's folder name, lowercase words joined by hyphens, e.g. \"project-tracking-gate\"." };
  if (!SLUG.test(slug) || slug.length > MAX_SLUG) {
    return { error: `slug "${text(args.slug)}" is not a project folder name: use lowercase letters, digits and single hyphens, up to ${MAX_SLUG} characters, e.g. "project-tracking-gate".` };
  }
  const title = oneLine(args.title);
  if (!title) return { error: "open_project needs a title: the project's name as people read it." };
  if (title.length > 200) return { error: "title is over 200 characters: use a short name and put the rest in goal." };
  const priority = text(args.priority).toUpperCase();
  if (!PRIORITIES.includes(priority)) {
    return { error: `priority ${priority ? `"${text(args.priority)}"` : "is missing"}: pass one of ${PRIORITIES.join(", ")} (P0 is most urgent).` };
  }
  const builder = oneLine(args.builder);
  if (!builder) return { error: "open_project needs a builder: who builds it (a bot or person name)." };
  const status = oneLine(args.status) || DEFAULT_STATUS;
  if (status.length > 60) return { error: "status is over 60 characters: use one of the folder's status words, e.g. \"in progress\"." };
  return {
    fields: {
      slug,
      title,
      priority,
      builder,
      owner: oneLine(args.owner),
      area: oneLine(args.area),
      status,
      goal: typeof args.goal === "string" ? args.goal.trim() : "",
    },
  };
}

/** The front note `open_project` writes. */
export function projectAboutNote({ title, priority, builder, owner, area, status, goal, held = true }) {
  return [
    "---",
    `title: ${frontMatterValue(title)}`,
    `status: ${frontMatterValue(status)}`,
    `priority: ${priority}`,
    `builder: ${frontMatterValue(builder)}`,
    // Its builder holds it from the start, unless it is put off (`workspaceStore/ownedProjects.js` One holder, SUPA-473)
    // or no mail reaches them (`held` false): its lowest owner is then asked to assign it.
    ...(!held || isResting(status) ? [] : [`assignee: ${frontMatterValue(builder)}`]),
    ...(owner ? [`owner: ${frontMatterValue(owner)}`] : []),
    ...(area ? [`area: ${frontMatterValue(area)}`] : []),
    "---",
    `# ${title}`,
    "",
    ...(goal ? [goal, ""] : []),
  ].join("\n");
}

async function existingText(store, path) {
  try {
    const object = await store.get(path);
    return object ? await object.text() : null;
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
  const roots = await projectRootsOf(store).catch(() => ["projects"]);
  const root = roots.find((each) => each === "projects") ?? roots[0] ?? "projects";
  const path = `${root}/${fields.slug}/${FRONT_NOTES[0]}`;
  for (const candidate of [path, `${root}/${fields.slug}${NOTE_SUFFIX.source.slice(0, -1)}`, `archive/${path}`]) {
    const note = await existingText(store, candidate);
    if (note === null) continue;
    const id = idOf(note);
    return toolText(
      `already exists: ${candidate}${id ? ` (${id})` : ""}\nproject: ${root}/${fields.slug}\n` +
        "Nothing was written: open_project never overwrites a project. Read it, and change it with write on that path.",
    );
  }
  const held = !(await hasNoInbox(store, fields.builder));
  const result = await toolWriteNote(store, scope, rules, overrides, { path, content: projectAboutNote({ ...fields, held }) }, { ...options, guardShrink: true });
  if (result?.isError) return result;
  const saved = await existingText(store, path);
  const id = saved === null ? null : idOf(saved);
  const first = result?.content?.[0];
  const savedLines = typeof first?.text === "string" ? first.text.split("\n") : [];
  const head = savedLines[0] ?? `written: ${path}`;
  const rest = savedLines.slice(1);
  const lines = [
    `opened project: ${path}${id ? ` (${id})` : ""}`,
    `project: ${root}/${fields.slug}${id ? ` · ${id}` : ""}`,
    `Link pull requests to it: put "${id ?? `${root}/${fields.slug}`}" in the PR title or body.`,
    ...(held ? [] : [`No assignee was set: ${fields.builder} has no mailbox here, so its nearest owner is asked to assign it. Set assignee to the bot that will carry it on.`]),
    ...rest.filter((line) => !line.startsWith("written: ")),
  ];
  // Kept as a `written: <path>` first line so the app link is added exactly as for a save (`notes/appLink.js`).
  return { ...result, content: [{ ...first, text: [head, ...lines].join("\n") }, ...(result.content ?? []).slice(1)] };
}

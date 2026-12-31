/** Pure Projects creation rules. `openProject.js` writes the resulting note. */
import { FRONT_NOTES } from "../shared/src/frontNotes.cjs";
import { isResting } from "./rules/projectTimeline.js";

export const PRIORITIES = Object.freeze(["P0", "P1", "P2", "P3", "P4"]);
export const DEFAULT_STATUS = "in progress";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SLUG = 80;
const FIELDS = Object.keys(createSchema().properties);

const text = (value) => (typeof value === "string" ? value.trim() : value === undefined || value === null ? "" : String(value).trim());
const oneLine = (value) => text(value).replace(/\s+/g, " ");

/** A front-matter value that reads back as written: plain where plain is safe, JSON-quoted otherwise. */
export function frontMatterValue(value) {
  const word = oneLine(value);
  if (/^[A-Za-z0-9@][A-Za-z0-9 ._@/+-]*$/.test(word) && !/:\s|\s#/.test(word)) return word;
  return JSON.stringify(word);
}

/** The call's fields, checked: `{ fields }` or `{ error }`. */
export function readOpenProject(args, frontNotes = FRONT_NOTES) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return { error: "open_project takes args { slug, title, priority, builder }." };
  const unknown = Object.keys(args).filter((key) => !FIELDS.includes(key) && !["context", "mailbox", "person_said"].includes(key));
  if (unknown.length) return { error: `open_project does not take ${unknown.join(", ")}: its args are ${FIELDS.join(", ")}.` };
  let slug = typeof args.slug === "string" ? args.slug.trim().toLowerCase() : "";
  slug = slug.replace(/^projects\//, "");
  for (const front of frontNotes) {
    if (slug.endsWith("/" + front.toLowerCase())) {
      slug = slug.slice(0, -front.length - 1);
      break;
    }
  }
  const suffix = noteSuffix(frontNotes);
  if (slug.endsWith(suffix)) slug = slug.slice(0, -suffix.length);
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

/** The front note `open_project` writes. `held`: whether its builder has an inbox, so it can hold the project. */
export function projectAboutNote({ title, priority, builder, owner, area, status, goal, held = true }) {
  return [
    "---",
    `title: ${frontMatterValue(title)}`,
    `status: ${frontMatterValue(status)}`,
    `priority: ${priority}`,
    `builder: ${frontMatterValue(builder)}`,
    // One put off is held by nobody until it is worked on.
    ...(!held || isResting(status) ? [] : [`assignee: ${frontMatterValue(builder)}`]),
    ...(owner ? [`owner: ${frontMatterValue(owner)}`] : []),
    ...(area ? [`area: ${frontMatterValue(area)}`] : []),
    "---",
    `# ${title}`,
    "",
    ...(goal ? [goal, ""] : []),
  ].join("\n");
}

function noteSuffix(frontNotes) {
  return frontNotes[0].slice(frontNotes[0].lastIndexOf("."));
}

// The write carrier always targets projects/. Other roots belong to discovery.
export function projectPaths(slug, frontNotes = FRONT_NOTES) {
  const folder = `projects/${slug}`;
  const path = `${folder}/${frontNotes[0]}`;
  const single = folder + noteSuffix(frontNotes);
  const current = [...frontNotes.map(name => folder + "/" + name), single];
  return { folder, path, candidates: [...current, ...current.map(name => "archive/" + name)] };
}

export function createSchema() {
  return {
    type: "object",
    description:
      "write action open_project: open a tracked project in one call. args { slug, title, priority (P0-P4), builder, owner?, area?, status? (default 'in progress'), goal? }. " +
      "Writes projects/<slug>/about.md through the normal save, so it gets its SUPA-NNN id and lifecycle.csv; a project already there is answered, never overwritten.",
    properties: {
      slug: { type: "string", description: "The project's folder name, lowercase words joined by hyphens, e.g. project-tracking-gate." },
      title: { type: "string", description: "The project's name as people read it." },
      priority: { type: "string", enum: [...PRIORITIES], description: "P0 is most urgent." },
      builder: { type: "string", description: "Who builds it." },
      owner: { type: "string", description: "Optional: who owns it. Left out, the writer." },
      area: { type: "string", description: "Optional: the area it belongs to." },
      status: { type: "string", description: `Optional: default '${DEFAULT_STATUS}'.` },
      goal: { type: "string", description: "Optional: what done looks like, written under the title." },
    },
    required: ["slug", "title", "priority", "builder"],
    additionalProperties: false,
  };
}

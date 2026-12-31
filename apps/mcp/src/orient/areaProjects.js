/**
 * The projects attached to an area (`orient { area }`): those whose front note says `area:` that folder or one inside it.
 * The workspace's object names them from its projects table (`packages/projects/object/projectIdFacts.js` `areaProjects`,
 * `docs/decisions/app-and-console/one-projects-table.md`), so no other area's project is looked at. Where the object cannot answer, every front note in the projects folder is read, as before.
 */

import { FRONT_NOTES } from "../lists/grammar.js";
import { resolveStatusList, statusGroupOf } from "../lists/statuses.js";
import { areaKey } from "../lists/areaKey.js";
import { factProps } from "../tree/facts.js";

/** The order projects are listed in, and the words their groups are said in. */
const GROUP_ORDER = ["in-progress", "not-started", "unplaced", "done"];
const GROUP_WORDS = { "in-progress": "in progress", "not-started": "not started", unplaced: "with a status no group holds", done: "done" };

const text = (value) => (typeof value === "string" ? value.trim() : Array.isArray(value) ? String(value[0] ?? "").trim() : "");
const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** Whether a path is a folder's front note under the projects folder. */
const frontIn = (projectsRoot) => (path) => typeof path === "string" && path.startsWith(`${projectsRoot}/`) && FRONT_NOTES.includes(nameOf(path));

/** Front matter by path, of the front notes at `paths` that have any. */
async function propertiesAt(store, paths) {
  const facts = paths.length === 0 ? null : await factProps(store, paths);
  const out = new Map();
  for (const [path, fact] of facts ?? []) if (fact.props) out.set(path, fact.props.properties ?? {});
  return out;
}

/** Front notes with their front matter: the projects the table names for this area, and the folders above each. Null where it cannot answer. */
async function fromTable(store, { projectsRoot, area, sees }) {
  if (typeof store?.objectFacts !== "function") return null;
  const answer = await store.objectFacts({ ask: "areaProjects", area }).catch(() => null);
  if (answer?.served !== true || !Array.isArray(answer.paths)) return null;
  const isFront = frontIn(projectsRoot);
  const found = answer.paths.filter((path) => isFront(path) && sees(path));
  // The folder that says which words mean done is one above the project (`lists/statuses.js` `resolveStatusList`).
  const above = new Set();
  for (const path of found) for (let at = parentOf(parentOf(path)); at !== ""; at = parentOf(at)) above.add(at);
  const lists = [...above].flatMap((folder) => FRONT_NOTES.map((name) => `${folder}/${name}`)).filter((path) => isFront(path) && sees(path));
  return await propertiesAt(store, [...new Set([...found, ...lists])]);
}

/** The same, of every front note in the projects folder this connection can see; null where the folder cannot be listed. */
async function fromNotes(store, { projectsRoot, listed }) {
  const entries = await listed();
  return entries === null ? null : await propertiesAt(store, entries.map(({ key }) => key).filter(frontIn(projectsRoot)));
}

/**
 * The projects whose front note says `area:` this folder or one inside it (a sub-area's projects are its area's too,
 * as the app counts them), each with its status group in its own folder's status list. Only front notes this
 * connection can see count, so a project it cannot see is never counted. `sees` judges a path at its clearance, and
 * `listed` reads the visible projects folder, for where the table cannot answer. Null where neither can.
 */
export async function attachedProjects(store, { projectsRoot, area, sees, listed }) {
  if (!projectsRoot) return [];
  const props = (await fromTable(store, { projectsRoot, area, sees })) ?? (await fromNotes(store, { projectsRoot, listed }));
  if (props === null) return null;
  const notes = [...props].map(([path, properties]) => ({ path, properties }));
  const key = areaKey(area);
  const byFolder = new Map();
  for (const { path, properties } of notes) {
    const said = text(properties.area).replace(/^\/+|\/+$/g, "");
    if (said === "" || /^(true|false)$/i.test(said)) continue;
    const saidKey = areaKey(said);
    if (saidKey !== key && !saidKey.startsWith(`${key}/`)) continue;
    const folder = parentOf(path);
    // A folder's first front note speaks for it, as everywhere else.
    const rank = FRONT_NOTES.indexOf(nameOf(path));
    if (byFolder.has(folder) && byFolder.get(folder).rank <= rank) continue;
    const status = text(properties.status);
    const group = status.toLowerCase() === "note" ? "unplaced" : (statusGroupOf(status, resolveStatusList(parentOf(folder), notes).list) ?? "unplaced");
    byFolder.set(folder, { folder, rank, status, group, owner: text(properties.owner), serves: saidKey === key ? null : said });
  }
  return [...byFolder.values()].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || a.folder.localeCompare(b.folder));
}

/** "2 in progress, 1 not started, 1 done", then one line per project. */
export function projectLines(projects) {
  if (projects.length === 0) return ["None yet."];
  const counts = GROUP_ORDER.map((group) => [group, projects.filter((project) => project.group === group).length]).filter(([, n]) => n > 0);
  const lines = [`${counts.map(([group, n]) => `${n} ${GROUP_WORDS[group]}`).join(", ")}.`];
  for (const project of projects) {
    const facts = [project.status || "no status", ...(project.owner ? [project.owner] : []), ...(project.serves ? [`serves ${project.serves}`] : [])];
    lines.push(`- ${project.folder}/ — ${facts.join(", ")}`);
  }
  return lines;
}

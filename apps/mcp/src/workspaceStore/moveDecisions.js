/**
 * What a move in the workspace object refuses by name, with the words to show (`moveWrites.js`):
 *
 *  - `OWN_FOLDER`: one of the folders a job keeps by name (the Inbox's Email and Meetings, Tex's transcripts, the data
 *    folder's metrics). Context files into them by name, so they stay where they are.
 *  - `TWIN` (owner, 2026-10-14, after an agent made `projects` beside `Projects` and nobody could remove it): names
 *    that differ only by case are one folder to a person, and a new top-level folder may not take the name of a job
 *    another folder does.
 *
 * Only what the caller can see counts: a neighbour hidden from them is never named, and never the reason.
 */

import { folderVisibleAtScope } from "./listing.js";
import folderRoles from "../../../../packages/shared/src/folderRoles.cjs";
import { INBOX_PART_LABEL, isDataPart, isInboxPart, isTexPart } from "../../../../packages/shared/src/folderJobInfo.cjs";

const { JOB_LABEL, jobOfName, siblingTwin, twinMessage } = folderRoles;

const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
const BESIDE = "so it stays where it is. You can add your own notes and folders beside it.";

/** The refusal for moving one of the folders a job keeps by name, or null. */
export function ownFolderRefusal(path, kind, jobs) {
  if (kind !== "folder") return null;
  const own = (said) => ({ code: "OWN_FOLDER", said: `${said}, ${BESIDE}` });
  if (isInboxPart(path, jobs.inbox)) return own(`${INBOX_PART_LABEL[nameOf(path)]} is one of the Inbox's own folders: Context files into it`);
  if (isTexPart(path, jobs.tex)) return own(`${nameOf(path)} is one of Tex's own folders: Tex files into it by name`);
  if (isDataPart(path, jobs.data)) return own(`${nameOf(path)} is one of the data folder's own folders: Context reads metrics from it by name`);
  return null;
}

/** The rows directly in `folder` (the root for an empty one). */
function childrenOf(sql, folder) {
  if (folder === "") return sql.exec("SELECT path, kind FROM ws_rows WHERE gone = 0 AND instr(path, '/') = 0").toArray();
  return sql.exec(
    "SELECT path, kind FROM ws_rows WHERE gone = 0 AND path >= ? || '/' AND path < ? || '0' AND instr(substr(path, length(?) + 2), '/') = 0",
    folder, folder, folder,
  ).toArray();
}

/**
 * The neighbour the first missing segment of `to` twins, or null: `{instead, said, last}`, the path to use instead, the
 * words that say so, and whether it is `to`'s own name rather than a folder on its way. Below a missing segment
 * everything is new, so there is nothing to compare with. `from` is the path being renamed, which is not its own twin:
 * `pay.md` may become `Pay.md`.
 */
export function nameTwin(sql, judge, { from, to, kind, jobs }) {
  const folderSees = (path) => judge.parsed !== null && folderVisibleAtScope(path, judge.clearance, judge.parsed.rules, judge.parsed.overrides);
  const seen = (row) => (row.kind === "folder" ? folderSees(row.path) : judge.sees({ path: row.path }));
  const isFolder = (path) =>
    sql.exec("SELECT 1 FROM ws_rows WHERE gone = 0 AND ((path = ? AND kind = 'folder') OR (path >= ? || '/' AND path < ? || '0')) LIMIT 1", path, path, path).toArray().length > 0;
  const segments = to.split("/");
  let index = 0;
  while (index < segments.length - 1) {
    const here = segments.slice(0, index + 1).join("/");
    if (here === from || !isFolder(here) || !folderSees(here)) break;
    index += 1;
  }
  const last = index === segments.length - 1;
  const name = segments[index];
  const topLevelFolder = index === 0 && (!last || kind === "folder");
  const rest = segments.slice(index + 1);
  if (topLevelFolder) {
    // The folder doing the job this name names, renamed or moved elsewhere, is the twin.
    const job = jobOfName(name);
    const home = job === null ? null : jobs[job] ?? null;
    if (home !== null && home.toLowerCase() !== name.toLowerCase() && home !== from && folderSees(home)) {
      const instead = [home, ...rest].join("/");
      return { instead, last, said: `${home} is already this workspace's ${JOB_LABEL[job]} folder, so use ${instead} instead of making ${name}.` };
    }
  }
  const parent = segments.slice(0, index).join("/");
  const siblings = childrenOf(sql, parent).filter((row) => row.path !== from && seen(row)).map((row) => nameOf(row.path));
  const twin = siblingTwin(name, siblings, { topLevelFolder });
  if (twin === null) return null;
  const instead = [...segments.slice(0, index), twin, ...rest].join("/");
  return { instead, last, said: twinMessage(name, twin, instead, index === 0) };
}

/** The refusal for a move to a name that twins a neighbour's, or null. */
export function twinRefusal(sql, judge, move) {
  const twin = nameTwin(sql, judge, move);
  return twin === null ? null : { code: "TWIN", said: twin.said };
}

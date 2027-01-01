/**
 * The workspace object's share reads (`api.js` `shares`): the locator a share link follows, and the grant set a share
 * dialog shows for one row. Unfiltered, as `ws.facts.rows` is: the caller judges what it shows.
 *
 * - `ws.share.entry` `{noteId, kind}` → `{served, path}`: the path of the one live row of that kind holding the note
 *   id, or `null` when there is none or two hold it (a duplicate the repair has not fixed). Mirrors
 *   `lib/shares/entryNote.ts` `liveEntryOf`.
 * - `ws.share.list` `{path}` → `{served, row, own, inherited}`: the live row at `path` (its kind and note id; `row: null` when none), its own
 *   grant record when that has a setting, else the nearest folder above it that has one. Mirrors `lib/nodes/shareList.ts`.
 * - `ws.share.opening` `{action, items, owner}` → `{served, pairs, leaves}`: the settings a copy, move or archive would take
 *   each item between (`../privacy/opening.js`), before anything is written. An archive names no `to`.
 * - `ws.share.settings` `{}` → `{served, rows}`: every live row with a setting of its own, with the
 *   note id a caller's names are matched by, and the sealed chat homes, for the `access.md` of a "Download as folders" archive (`lib/filesFns/exportAccess.ts`).
 *
 * Served only once the notes live here (home `object`); before that the control plane's own rows answer.
 */

import { archiveDestination } from "../../../../packages/shared/src/archiveMirror.cjs";
import { archiveRoot } from "../privacy/engine.js";
import { openingLeaves, openingPairs } from "../privacy/opening.js";
import { HOMES } from "./api.js";
import { folderJobsAnswer } from "./jobsAnswer.js";
import { waitForMarks } from "./marks.js";
import { WorkspaceRowRefused } from "./rows.js";

export const SHARE_OPS = Object.freeze({ ENTRY: "ws.share.entry", LIST: "ws.share.list", OPENING: "ws.share.opening", SETTINGS: "ws.share.settings" });

const KINDS = new Set(["file", "folder"]);

/** The folders above a path, nearest first: "a/b/c.md" gives "a/b", then "a". */
const ancestorsNearestFirst = (path) =>
  path
    .split("/")
    .slice(0, -1)
    .map((_, index, parts) => parts.slice(0, index + 1).join("/"))
    .reverse();

/** A row's access record: keyed by its kind and its token (its note id, or its row id for a folder with none). */
const recordOf = (set, row) => set.rows.find((record) => record.kind === row.kind && record.token === (row.noteId ?? row.id)) ?? null;

/** A record has a setting when it carries a base or any grantee. */
const hasSetting = (record) => record !== null && (record.base !== null || record.grantees.length > 0);

/** Who and the role only: who wrote a grant (`grantedBy`) stays in the object, as the share list never shows it. */
const grantOf = (record, path = undefined) => ({
  ...(path === undefined ? {} : { path }),
  base: record.base,
  grantees: record.grantees.map((grantee) => ({ kind: grantee.kind, id: grantee.id, role: grantee.role })),
});

function entryAnswer(rows, fields) {
  if (typeof fields.noteId !== "string" || fields.noteId === "" || fields.noteId.length > 64) throw new WorkspaceRowRefused("a share names its note id");
  if (!KINDS.has(fields.kind)) throw new WorkspaceRowRefused("a share is a file or a folder");
  const live = rows.liveByNoteId(fields.noteId, fields.kind);
  return { served: true, path: live.length === 1 ? live[0].path : null };
}

function listAnswer(store, fields) {
  if (typeof fields.path !== "string" || fields.path === "" || fields.path.length > 4096 || fields.path.includes("\0")) throw new WorkspaceRowRefused("a share list names its path");
  const row = store.rows.byPath(fields.path);
  if (row === null) return { served: true, row: null };
  const set = typeof store.access?.set === "function" ? store.access.set() : null;
  const answer = { served: true, row: { kind: row.kind, noteId: row.noteId ?? null }, own: null, inherited: null };
  // No access set held: nothing is shown as granted, and the control plane's own list answers.
  if (set === null) return answer;
  const own = recordOf(set, row);
  if (hasSetting(own)) return { ...answer, own: grantOf(own) };
  for (const path of ancestorsNearestFirst(fields.path)) {
    const folder = store.rows.byPath(path);
    if (folder === null || folder.kind !== "folder") continue;
    const record = recordOf(set, folder);
    if (hasSetting(record)) return { ...answer, inherited: grantOf(record, path) };
  }
  return answer;
}

const ACTIONS = new Set(["move", "copy", "archive"]);
const MAX_ITEMS = 500;
const text = (value) => typeof value === "string" && value !== "" && value.length <= 4096 && !value.includes("\0");

function openingAnswer(store, { action, items, owner }) {
  if (!ACTIONS.has(action) || typeof owner !== "boolean") throw new WorkspaceRowRefused("an opening names its action and who asks");
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) throw new WorkspaceRowRefused("an opening names its items");
  if (!items.every((item) => text(item?.from) && (action === "archive" || text(item.to)))) throw new WorkspaceRowRefused("an item names where from and where to");
  const rows = typeof store.access?.judged === "function" ? store.access.judged() : null;
  // No access set held: the control plane's own rows answer.
  if (rows === null) return { served: false };
  if (action !== "archive") return { served: true, pairs: openingPairs(rows, { action, items, owner }), leaves: openingLeaves(rows, { action, items }) };
  const root = folderJobsAnswer(store.rows.folderRoles(), () => true).jobs.archive ?? archiveRoot(store.access.render("member")?.folders ?? []);
  // No archive: the archive itself says so.
  if (root === null) return { served: true, pairs: [], leaves: [] };
  const placed = items.map(({ from }) => ({ from, to: archiveDestination(root, from) }));
  return { served: true, pairs: openingPairs(rows, { action, owner, items: placed }), leaves: openingLeaves(rows, { action, items: placed }) };
}

async function settingsAnswer(store) {
  // Never while a change to who can see what is still landing.
  if (await waitForMarks(store.marks ?? null)) return { served: false, behind: true };
  const rows = typeof store.access?.judged === "function" ? store.access.judged() : null;
  if (rows === null) return { served: false };
  const live = rows.filter((row) => row.sealed === true || store.rows.byPath(row.path)?.kind === row.kind);
  return { served: true, rows: live.map((row) => ({ noteId: row.noteId, kind: row.kind, ...(row.sealed === true ? { sealed: true } : {}), ...grantOf({ base: row.base ?? null, grantees: row.grantees }, row.path) })) };
}

/** One of the share reads above, or null for any other op. */
export function shareCall(store, op, fields) {
  if (!Object.values(SHARE_OPS).includes(op)) return null;
  if (store.rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
  if (op === SHARE_OPS.OPENING) return Response.json(openingAnswer(store, fields));
  if (op === SHARE_OPS.SETTINGS) return settingsAnswer(store).then((answer) => Response.json(answer));
  return Response.json(op === SHARE_OPS.ENTRY ? entryAnswer(store.rows, fields) : listAnswer(store, fields));
}

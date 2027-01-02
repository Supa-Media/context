/**
 * Who this workspace's rows name, for the control plane, which holds the groups, the addresses and the links and no row:
 *
 * - `ws.access.named` `{}` → `{groups: [{id, rows}], emails}`: each group a row is shared with, on how many rows, and each
 *   address. The control plane answers who they are (`grantFacts.js`), and tells an owner how much a group opens.
 * - `ws.access.outside` `{path}` → `{outside, ids}`: whether anybody outside the workspace is named on the note or on a
 *   folder above it, and what a link would name them by: the id and the path of each of those, and of each note that
 *   links to this one (a note shared with a person opens the notes it links to). `outside` is true for a path nothing is
 *   at, for a note in the website's folder, for anybody this object can't place, and while the links can't be told: a
 *   seat run answers only in a note it knows stays inside. Asked with `links: true`, `linked` beside it: whether a
 *   share link kept here opens the note to somebody outside, null while that can't be said (`linkedOutsideHere`).
 */

import { bareNameOf } from "../tree/links.js";
import { heldFolderJobs } from "./jobsAnswer.js";

/** The most notes linking to one note that are named. */
const LINKING = 200;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

export const ACCESS_NAMED = "ws.access.named";
export const ACCESS_OUTSIDE = "ws.access.outside";

export function namedHere(sql) {
  const groups = new Map();
  const emails = new Set();
  for (const row of all(sql.exec("SELECT token, kind, grantees FROM ws_access INDEXED BY ws_access_granted WHERE grantees <> '[]'"))) {
    for (const { kind, id } of JSON.parse(row.grantees)) {
      if (kind === "email") emails.add(id.trim().toLowerCase());
      if (kind === "group") groups.set(id, (groups.get(id) ?? new Set()).add(`${row.kind}:${row.token}`));
    }
  }
  return { groups: [...groups].map(([id, rows]) => ({ id, rows: rows.size })), emails: [...emails] };
}

/**
 * The notes that may link to `path`, or `null` when they can't all be told. A link is kept as it was written, and a share
 * reads it from its note's own folder, so the path is looked up as every folder above it would write it. A note whose
 * links aren't known may be one.
 */
function linkingTo(store, path) {
  const names = path.split("/");
  const answer = store.facts?.links({ sources: names.map((_, at) => names.slice(at).join("/")), names: [bareNameOf(path)] }, () => true);
  if (answer?.served !== true || !answer.candidates) return null;
  const from = [...new Set([...answer.candidates.pointing, ...answer.candidates.unparsed])].filter((at) => at !== path);
  return from.length > LINKING ? null : from;
}

/** `store` is the object's: its rows and who may see them, its members, who its addresses are, and its notes' links. */
export function outsideHere(store, path) {
  const note = typeof path === "string" ? store.rows.byPath(path) : null;
  const linking = note ? linkingTo(store, path) : null;
  const site = heldFolderJobs(store.sql, () => true).jobs.website;
  if (linking === null || (site && path.startsWith(`${site}/`))) return { outside: true, ids: [] };
  const member = (id) => typeof id === "string" && store.members.member(id) !== null;
  const inside = ({ kind, id }) => {
    if (kind === "members" || kind === "group") return true;
    if (kind === "user") return member(id);
    return kind === "email" && member(store.grantFacts?.of("email", id));
  };
  const outside = all(store.sql.exec(`SELECT token, kind, path, grantees FROM ws_access INDEXED BY ws_access_granted WHERE grantees <> '[]'`)).some((row) => {
    const grantees = JSON.parse(row.grantees);
    if (grantees.every(inside)) return false;
    const at = store.access.standsAt(row);
    return at === path || (row.kind === "folder" && path.startsWith(`${at}/`));
  });
  const names = path.split("/");
  const held = names.slice(1).map((_, at) => names.slice(0, at + 1).join("/"));
  const ids = [...held, path, ...linking].flatMap((at) => {
    const row = store.rows.byPath(at);
    return row ? [row.noteId ?? row.id, at] : [at];
  });
  return { outside, ids: [...new Set(ids)] };
}

/**
 * Who this workspace's rows name, for the control plane, which holds the groups, the addresses and the links and no row:
 *
 * - `ws.access.named` `{}` → `{groups: [{id, rows}], emails}`: each group a row is shared with, on how many rows, and each
 *   address. The control plane answers who they are (`grantFacts.js`), and tells an owner how much a group opens.
 * - `ws.access.outside` `{path}` → `{outside, ids}`: whether anybody outside the workspace is named on the note or on a
 *   folder above it, and the ids of all of those, which a link names them by. `outside` is true for a path nothing is at
 *   and for anybody this object can't place: a seat run answers only in a note it knows stays inside.
 */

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

/** `store` is the object's: its rows and who may see them, its members and who its addresses are. */
export function outsideHere(store, path) {
  const note = typeof path === "string" ? store.rows.byPath(path) : null;
  if (!note) return { outside: true, ids: [] };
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
  const above = names.slice(1).map((_, at) => store.rows.byPath(names.slice(0, at + 1).join("/")));
  return { outside, ids: [...above.filter((row) => row), note].map((row) => row.noteId ?? row.id) };
}

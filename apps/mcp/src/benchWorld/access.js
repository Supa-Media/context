/**
 * A world workspace's access set, kept in its own object as the control plane would push one (`ws.apply` with
 * `access`), so the object decides a world's sharing itself: `set_visibility` by handle, a grant, a narrowing. A world
 * has no control plane to push it, so `/bench/access` (`searchBench/store.js`) runs this inside the bench object.
 *
 * `bases` (`[{path, kind, base}]`) set each named row's tier; every grantee the object already holds is kept, so
 * putting more notes into a world never takes back a share made in it. The rules reads are judged by are rendered
 * from the set just kept (`keepRules`), and its parity recorded, so `judgingSet` takes it.
 */

import { keepRules } from "../workspaceStore/accessWrite.js";

const BASES = new Set(["private", "team"]);

export function seedAccess(store, { bases = [] } = {}, now = Date.now()) {
  const held = store.access.set();
  const rows = new Map((held?.rows ?? []).map((row) => [`${row.kind}:${row.token}`, row]));
  for (const entry of bases) {
    if (!entry || !BASES.has(entry.base)) throw new Error("a world base is private or team");
    const row = store.rows.byPath(String(entry.path));
    if (row === null || row.kind !== entry.kind) continue;
    const token = row.noteId ?? row.id;
    const key = `${row.kind}:${token}`;
    rows.set(key, { token, kind: row.kind, path: row.path, base: entry.base, grantees: rows.get(key)?.grantees ?? [] });
  }
  const version = Math.max(now, (held?.version ?? 0) + 1, (store.access.minted() ?? 0) + 1);
  const set = { version, rows: [...rows.values()], pending: [], accounts: false, sealsChats: false, moving: 0 };
  const kept = store.access.put(set);
  if (!kept.kept) throw new Error("the world's access set was not kept");
  keepRules({ access: store.access, rows: store.rows, now }, version);
  const parity = store.access.check(set, { member: store.rows.rules("member"), guest: store.rows.rules("guest") }, now);
  store.access.recordParity(parity, now);
  return { version, rows: set.rows.length, parity };
}

/** The bases a world's rules give (`world.js` `rulesFor`): its folders' and its notes' tiers. */
export const basesOf = (rules) => [
  ...(rules.folders ?? []).map((folder) => ({ path: folder.prefix, kind: "folder", base: folder.visibility })),
  ...(rules.notes ?? []).map((note) => ({ path: note.path, kind: "file", base: note.visibility })),
];

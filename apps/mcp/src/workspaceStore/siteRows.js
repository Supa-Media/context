/**
 * A workspace's website: this object is its only owner (SUPA-93; `docs/decisions/websites/object-sites.md`).
 *
 * What is kept is whether it is on, the pages it publishes now, and its last five versions, each page's published words
 * beside them. A page is a note: these rows never say who may read one, and nothing a visitor is shown comes from here
 * before `siteScan.js` has held it to the notes as they are now.
 *
 * **Published words are kept once.** A copy is found by the sha256 of its bytes, so five versions of a page nobody
 * changed are one copy, and a copy no page and no version names is deleted in the same step.
 *
 * Pages are named as the site names them, `website/about.md`, wherever its folder is (`packages/website/src/root.ts`).
 */

import { etagHex } from "../../../../packages/shared/src/texContract/objectEtag.cjs";
import { texObjects } from "../texStore/objects.js";

/** Versions kept to go back to (decided by the owner, 2026-10-03). */
export const KEPT_VERSIONS = 5;

const TABLES = Object.freeze({ objects: "ws_site_copies", chunks: "ws_site_copy_chunks" });
const OFF = Object.freeze({ on: false, onAt: null, onBy: null, revision: 0, release: null, publishedAt: null, mark: null });

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The object's website, over `sql`. A change of more than one of these belongs in one transaction, which its caller opens. */
export function workspaceSite(sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_site (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const copies = texObjects(sql, { tables: TABLES });
  const held = (name, none) => {
    const row = all(sql.exec("SELECT value FROM ws_site WHERE name = ?", name))[0];
    return row ? JSON.parse(row.value) : none;
  };
  const keep = (name, value) => sql.exec("INSERT INTO ws_site (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, JSON.stringify(value));
  const site = {
    /** `{on, onAt, onBy, revision, release, publishedAt, mark}`. `revision` moves with everything a visitor could be shown. */
    state: () => ({ ...OFF, ...held("state", {}) }),
    setState: (changes) => keep("state", { ...site.state(), ...changes }),
    /** The pages published now: a route's status (`WebsiteRouteStatus`), with `copy`, its published words. */
    routes: () => held("routes", []),
    setRoutes: (routes) => keep("routes", routes),
    /** Newest first: `{release, revision, publishedAt, pages: [{path, copy}]}`. */
    versions: () => held("versions", []),
    setVersions: (versions) => keep("versions", versions.slice(0, KEPT_VERSIONS)),
    /** Keep one page's published words, answering what finds them again. */
    keepCopy(bytes) {
      const copy = etagHex(bytes);
      if (copies.head(copy) === null) copies.putPrepared(copy, bytes, copy);
      return copy;
    },
    /** One copy's words, or null. */
    copy(name) {
      const found = copies.get(name);
      return found === null ? null : new TextDecoder().decode(found.body);
    },
    /** Delete every copy that no page and no version names. */
    dropUnused() {
      const named = new Set([...site.routes().map(({ copy }) => copy), ...site.versions().flatMap(({ pages }) => pages.map(({ copy }) => copy))]);
      copies.delete(all(sql.exec("SELECT key FROM ws_site_copies")).map(({ key }) => key).filter((key) => !named.has(key)));
    },
  };
  return site;
}

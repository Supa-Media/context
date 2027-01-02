/**
 * A website held to the notes it was published from (`siteRows.js`), in the object that holds both.
 *
 * Two rules, and everything here is one of them (`docs/decisions/websites.md`):
 * - **Nothing new reaches a visitor but by Publish.** A save changes the note.
 * - **A page that asks to stop being published stops at once.** Deleted, moved, drafted, made members-only, held back
 *   by the workspace's rules or encrypted, it is off the site at the next ask (`heldSite`).
 *
 * So each ask first compares a mark of the published pages' notes and the rules with the one last worked out from,
 * and reads the notes again only where it moved. There is nothing to schedule, and nothing is ever pending. A page may
 * also name notes anyone with a link can open, so those have a mark of their own (`linked`), and the revision moves with it.
 *
 * Every note is read at one clearance, the team's with no granted names (`shareEye.js`): what a page may say is never
 * more than its note already gave the workspace.
 */

import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { etagHex } from "../../../../packages/shared/src/texContract/objectEtag.cjs";
import { buildWebsiteRouteStatuses } from "../../../../packages/shared/src/websiteMetadata.ts";
import { DEFAULT_WEBSITE_ROOT } from "../../../../packages/shared/src/websiteRoutes.ts";
import { referencedWebsitePages } from "../../../../packages/website/src/folders.ts";
import { narrowedRows } from "../../../../packages/website/src/narrowing.ts";
import { namesWebsite, realSitePath, siteNameOf } from "../../../../packages/website/src/root.ts";
import { isEncryptedNote } from "../encryption/format.js";
import { siteFlagsOf, websiteTextRestricts } from "../tree/siteFlags.js";
import { heldFolderJobs } from "./jobsAnswer.js";
import { FILE_SHAPES, WorkspaceRowRefused } from "./rows.js";
import { teamEye } from "./shareEye.js";
import { publicNotesMark } from "./shareLinkOpens.js";

/** Notes under the website's own folder that one site may have. */
export const MAX_SITE_PAGES = 500;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const refuse = (message) => new WorkspaceRowRefused(message);

/** The folder doing the website's job now. */
export const siteFolder = ({ sql }) => heldFolderJobs(sql, () => true).jobs.website ?? DEFAULT_WEBSITE_ROOT;

/** The live notes at `paths` as the site names them: path → `{noteId, etag, uploaded}`, `etag` null where its words are not here. */
export function siteNotes({ sql }, root, paths) {
  const named = new Map(paths.map((path) => [realSitePath(root, path), path]));
  const rows = all(
    sql.exec(
      `SELECT r.path AS path, r.note_id AS noteId, r.uploaded AS uploaded, o.etag AS etag
         FROM json_each(?) AS asked CROSS JOIN ws_rows r INDEXED BY ws_rows_live_files ON r.path = asked.value AND r.gone = 0 AND r.kind = 'file'
         LEFT JOIN objects o ON o.key = 'notes/' || r.note_id || '.md'
        ORDER BY r.path, r.at`,
      JSON.stringify([...named.keys()]),
    ),
  );
  return new Map(rows.map(({ path, noteId, uploaded, etag }) => [named.get(path), { noteId, etag: etag ?? null, uploaded: uploaded === null ? null : Number(uploaded) }]));
}

const bytesOf = ({ objects }, { noteId }) => objects.get(`notes/${noteId}.md`)?.body ?? null;

const rulesMarks = new WeakMap();
/** The rules' own mark, worked out once for each: `rows.rules` answers one object until their text changes. */
function rulesMark(rules) {
  if (!rulesMarks.has(rules)) rulesMarks.set(rules, etagHex(new TextEncoder().encode(JSON.stringify(rules))));
  return rulesMarks.get(rules);
}

/**
 * The website as it may be shown now, or null where this object can't judge: `{state, root, routes, unread}`. `unread`
 * is the pages whose notes could not be read, which says nothing about whether they are still published.
 */
export async function heldSite(store, now) {
  const { site, rows } = store;
  // Asked first: everything after it is read and written with nothing in between.
  const named = await publicNotesMark(store, now);
  const sees = teamEye(rows);
  if (sees === null) return null;
  const root = siteFolder(store);
  const routes = site.routes();
  const versions = site.versions();
  const kept = [...new Set([...routes.map(({ objectKey }) => objectKey), ...versions.flatMap(({ pages }) => pages.map(({ path }) => path))])].sort();
  const notes = siteNotes(store, root, kept);
  const mark = etagHex(new TextEncoder().encode(JSON.stringify([root, rulesMark(rows.rules("member")), kept.map((path) => [path, notes.get(path)?.etag ?? null])])));
  const state = site.state();
  // Where nobody can say what is linked, the page itself says it is incomplete (`sitePage.js`), and nothing moves.
  const linked = named === null ? state.linked : etagHex(new TextEncoder().encode(JSON.stringify(named)));
  // The first time they are known, nothing was kept with them.
  const relinked = state.linked !== null && linked !== state.linked;
  if (state.mark === mark) {
    if (linked !== state.linked) site.setState({ linked, ...(relinked ? { revision: state.revision + 1 } : {}) });
    return { state: site.state(), root, routes, unread: new Set() };
  }

  const unread = new Set();
  const withheld = new Set();
  const live = new Map();
  for (const [path, note] of notes) {
    const body = sees({ path: realSitePath(root, path), kind: "file" }) ? bytesOf(store, note) : undefined;
    const text = body ? new TextDecoder().decode(body) : body;
    if (text === null) unread.add(path);
    else if (text === undefined || isEncryptedNote(text)) withheld.add(path);
    else live.set(path, text);
  }
  const shown = routes.filter(({ objectKey }) => !unread.has(objectKey));
  const gone = new Set(narrowedRows(shown, await statusesNow(shown, live), new Set([...live].filter(([, text]) => websiteTextRestricts(text)).map(([path]) => path))).map(({ objectKey }) => objectKey));
  // While a page of the site's own can't be read, nobody can say it stopped naming its folder: a note under its address
  // leaves only for what the note itself asks.
  const closed = routes.flatMap(({ objectKey, routePath }) => (unread.has(objectKey) && namesWebsite(objectKey) && routePath !== null ? [routePath === "/" ? "/" : `${routePath}/`] : []));
  if (closed.length > 0) {
    for (const { objectKey, audience, routePath } of shown) {
      if (namesWebsite(objectKey) || !live.has(objectKey) || !closed.some((address) => routePath.startsWith(address))) continue;
      const flags = siteFlagsOf(live.get(objectKey));
      if (!flags.draft && !(audience === "public" && flags.restricts)) gone.delete(objectKey);
    }
  }
  const left = routes.filter(({ objectKey }) => !gone.has(objectKey));
  // Something changed the site while this was worked out: it is worked out again from what is there.
  const current = site.state();
  if (current.release !== state.release || current.revision !== state.revision) return await heldSite(store, now);
  const moved = { ...(gone.size > 0 || relinked ? { revision: state.revision + 1 } : {}), mark: unread.size > 0 ? null : mark, linked };
  store.transact(() => {
    // A deleted page keeps its copies to go back to; one held back or locked loses them from every version.
    if (withheld.size > 0) site.setVersions(versions.map((version) => ({ ...version, pages: version.pages.filter(({ path }) => !withheld.has(path)) })));
    if (gone.size > 0) site.setRoutes(left);
    if (gone.size > 0 || withheld.size > 0) site.dropUnused();
    site.setState(moved);
  });
  return { state: site.state(), root, routes: left, unread };
}

/** What the published pages' notes say now, each at the address it has now. A note no page names any more says nothing. */
async function statusesNow(routes, live) {
  const own = routes.map(({ objectKey }) => objectKey).filter((path) => path.startsWith(`${DEFAULT_WEBSITE_ROOT}/`) && live.has(path));
  const pages = own.map((objectKey) => ({ objectKey, markdown: live.get(objectKey) }));
  // A page under the website's own folder is at the address its file gives it, whatever another page now says of it: a
  // layout nobody names any more would read as a page of its own. Only a note some folder brought in can move.
  const at = new Map(routes.map(({ objectKey, routePath }) => [objectKey, routePath]));
  const statuses = buildWebsiteRouteStatuses(pages).map((status) => ({ ...status, routePath: at.get(status.objectKey) }));
  const published = routes.map(({ objectKey }) => objectKey).filter((path) => live.has(path));
  const named = await referencedWebsitePages(
    statuses,
    pages,
    async (folder) => published.filter((path) => path.startsWith(`${folder}/`)),
    async (keys) => ({ pages: keys.map((objectKey) => ({ objectKey, markdown: live.get(objectKey) })), etags: new Map() }),
    refuse,
  );
  return [...statuses, ...named.statuses];
}

/**
 * The whole site as `sees` lets it be read, for Publish and for its owner's list: each page's status with its note's
 * `etag`, and its words (`text`). A note that could not be read fails it, since a page left out reads as a page gone.
 */
export async function scanSite(store, sees) {
  const root = siteFolder(store);
  const bodies = new Map();
  const list = async (folder) => {
    const found = store.rows
      .filesUnder(`${folder === DEFAULT_WEBSITE_ROOT ? root : folder}/`, null, null, FILE_SHAPES.PATHS)
      .map(({ path }) => path)
      .filter((path) => isNotePath(path) && sees({ path, kind: "file" }));
    return folder === DEFAULT_WEBSITE_ROOT ? found.map((path) => siteNameOf(root, path)) : found.filter((path) => siteNameOf(root, path) === null);
  };
  const read = async (keys) => {
    const pages = [];
    const etags = new Map();
    for (const [path, note] of siteNotes(store, root, keys)) {
      const body = bytesOf(store, note);
      if (body === null) throw refuse("a website page could not be read");
      const markdown = new TextDecoder().decode(body);
      if (isEncryptedNote(markdown)) continue;
      pages.push({ objectKey: path, markdown });
      etags.set(path, note.etag);
      bodies.set(path, body);
    }
    return { pages, etags };
  };
  const paths = await list(DEFAULT_WEBSITE_ROOT);
  if (paths.length > MAX_SITE_PAGES) throw refuse(`A website may contain at most ${MAX_SITE_PAGES} route files.`);
  const { pages, etags } = await read(paths);
  const own = buildWebsiteRouteStatuses(pages, { wholeSite: true });
  const named = await referencedWebsitePages(own, pages, list, read, refuse);
  for (const [path, etag] of named.etags) etags.set(path, etag);
  return [...own, ...named.statuses].map((status) => ({ status, etag: etags.get(status.objectKey), bytes: bodies.get(status.objectKey) }));
}

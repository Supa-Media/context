/**
 * What a website shows at one address, answered by the workspace object that holds it (`siteRows.js`, `siteScan.js`).
 *
 * The answer is the page's words as Publish kept them, its lists drawn and its links made addresses, with the site's
 * menu. Its pictures, emoji and look are the gateway's to add, from the names and the code notes given here: they are
 * read from storage, and this object keeps no more than text.
 *
 * Nobody is told why an address shows nothing. A members-only page asks somebody signed out to sign in, and is not there
 * for somebody who is no member. `incomplete` says part of this could not be read, so no copy of it may be kept.
 */

import { stripWebsiteCast } from "../../../../packages/shared/src/websiteCast.ts";
import { stripWebsiteJoin } from "../../../../packages/shared/src/websiteJoin.ts";
import { parseWebsitePage } from "../../../../packages/shared/src/websiteMetadata.ts";
import { previewImageField } from "../../../../packages/shared/src/websitePreviewImage.ts";
import { DEFAULT_WEBSITE_ROOT, websiteFileAddressAlias, websiteRouteLookupKey } from "../../../../packages/shared/src/websiteRoutes.ts";
import { normalizeNotePath } from "../../../../packages/shared/src/cleanUrls.cjs";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { shortLinkSlugFrom } from "../../../../packages/shared/src/shortLinkSlug.cjs";
import { SHARE_ROUTE } from "../../../../packages/shared/src/shareLink.cjs";
import { folderListFor, folderPagesUnder } from "../../../../packages/website/src/folders.ts";
import { rewriteWebsiteLinks, websiteHrefFor, websiteReferencedSharePaths } from "../../../../packages/website/src/links.ts";
import { namesWebsite, siteNameOf } from "../../../../packages/website/src/root.ts";
import { isEncryptedNote } from "../encryption/format.js";
import { inlineTags, listLoadsSubfolders, noteHeading, noteProperties, renderEvaluatedListBlocks, selectListRows } from "../lists.js";
import { SHARE_OPEN_OPS, serveShareOpens } from "./shareLinkOpens.js";
import { heldSite, siteNotes } from "./siteScan.js";

const MAX_LISTED = 500;

/** The text that changes whenever anything a visitor could be shown does. The router reads its last part. */
export const revisionOf = ({ revision, release }) => `${revision}:${release ?? "unpublished"}:scanned`;

/** `{path, userId, handle, hosts, designs}` → `{served, on, revision, page}`, or `served: false` where this object can't judge. */
export async function pageAnswer(store, { path, userId, handle, hosts, designs }, now) {
  if (!store.site.state().on) return { served: true, on: false };
  const held = await heldSite(store, now);
  if (held === null) return { served: false };
  const { state, routes, unread } = held;
  const member = userId !== null && store.members.member(userId) !== null;
  const navigation = menuOf(routes);
  const answer = (page) => ({ served: true, on: true, revision: revisionOf(state), page: { navigation, ...page } });
  const nothing = answer({ kind: "unavailable" });

  const route = await routeAt(store, routes, path, now);
  if (route === null || (route.code !== undefined && (route.code !== "html" || !designs))) return nothing;
  if (route.audience === "members" && !member) return userId === null ? answer({ kind: "authentication_required", routePath: route.routePath }) : nothing;
  const text = unread.has(route.objectKey) ? null : store.site.copy(route.copy);
  if (text === null) return answer({ kind: "unavailable", incomplete: true });

  const shown = {
    kind: "page",
    objectKey: route.objectKey,
    routePath: route.routePath,
    audience: route.audience,
    title: route.title,
    description: route.description,
    ...previewImageField(text),
    ...(designs ? lookOf(store, routes, route, text, member) : {}),
    // A member may be shown more than this, so a page kept for everybody is not theirs.
    ...(routes.some(({ audience }) => audience === "members") ? { memberParts: true } : {}),
  };
  // An HTML page's words are its HTML: its prose is notes, never published.
  if (route.code === "html") return answer({ ...shown, markdown: "" });
  const { entries, incomplete } = await catalogOf(store, held, now);
  const listed = folderListFor(route.objectKey, text, parseWebsitePage(text).body, folderPagesUnder(routes, route.routePath, member));
  // A cast and a join block are the homepage's own (`websiteCast.ts`, `websiteJoin.ts`): no served page draws them.
  const withLists = await drawLists(store, held, stripWebsiteJoin(stripWebsiteCast(listed)), route.objectKey, entries, member);
  const links = { fromPath: route.objectKey, handle, ownedHosts: hosts, catalog: entries, ...(route.audience === "public" ? { publicRoutePath: route.routePath } : {}) };
  const open = new Set(websiteReferencedSharePaths(withLists, links).filter((share) => wordsNow(store, held.root, share) !== null));
  return answer({ ...shown, markdown: rewriteWebsiteLinks(withLists, links, open), ...(incomplete ? { incomplete: true } : {}) });
}

function menuOf(routes) {
  return routes
    .filter(({ audience, nav, routePath }) => audience === "public" && nav !== null && routePath !== null)
    .sort((left, right) => left.nav - right.nav || left.routePath.localeCompare(right.routePath))
    .map(({ routePath, title }) => ({ routePath, title }));
}

/**
 * The page at `path`: its own address, the one its file's name gives (`/index` is `/`), or the one context.lc writes for
 * it (`/summer-camp` for `/Summer Camp`). Two pages that clean to one address are at neither, and a link of that short
 * name keeps it.
 */
async function routeAt(store, routes, path, now) {
  const at = (address) => routes.find(({ routePath }) => routePath !== null && websiteRouteLookupKey(routePath) === websiteRouteLookupKey(address)) ?? null;
  const alias = websiteFileAddressAlias(path);
  const found = at(path) ?? (alias === null ? null : at(alias));
  if (found !== null) return found;
  const clean = normalizeNotePath(path);
  const cleaned = clean === null ? [] : routes.filter(({ routePath }) => routePath !== null && normalizeNotePath(routePath) === clean);
  if (cleaned.length !== 1) return null;
  const slug = path.slice(1).includes("/") ? null : shortLinkSlugFrom(path.slice(1));
  const link = slug === null ? null : await serveShareOpens(store, SHARE_OPEN_OPS.NAMED, { slug }, now).catch(() => null);
  return typeof link?.audience === "string" ? null : cleaned[0];
}

/** What a page is drawn with: the site's frame, the layout it names and every stylesheet, less what is only for members. */
function lookOf({ site }, routes, route, text, member) {
  const html = route.code === "html";
  const layout = html ? null : parseWebsitePage(text).layout;
  const notes = routes
    .filter(({ code, objectKey }) => code === "frame" || code === "style" || (code === "layout" && objectKey === `${DEFAULT_WEBSITE_ROOT}/${layout}.html.md`))
    .filter(({ audience }) => audience === "public" || member)
    .sort((left, right) => left.objectKey.localeCompare(right.objectKey))
    .map(({ objectKey, code, copy }) => ({ objectKey, role: code, text: site.copy(copy) }));
  return notes.length === 0 && !html ? {} : { look: { notes, ...(html ? { page: text } : {}) } };
}

/** Everywhere a page may link to: the site's own pages, then the notes anyone with a link can open. */
async function catalogOf(store, { routes, root }, now) {
  const own = routes
    .filter(({ routePath }) => routePath !== null)
    .map(({ objectKey, routePath, audience, copy }) => ({ kind: "route", objectKey, href: routePath, audience, sourceEtag: null, copy }));
  const { served, links } = await serveShareOpens(store, SHARE_OPEN_OPS.PUBLIC, {}, now).catch(() => ({ served: false }));
  if (served !== true) return { entries: own, incomplete: true };
  const shares = links
    .filter(({ path }) => siteNameOf(root, path) === null && !namesWebsite(path))
    .map(({ path, token }) => ({ kind: "share", objectKey: path, href: `${SHARE_ROUTE}/${token}`, audience: "public", sourceEtag: null }));
  return { entries: [...own, ...shares], incomplete: false };
}

/** A note's words now, or null where it has none to show a stranger. */
function wordsNow(store, root, path) {
  const note = siteNotes(store, root, [path]).get(path);
  const body = note === undefined ? undefined : store.objects.get(`notes/${note.noteId}.md`)?.body;
  const text = body === undefined ? null : new TextDecoder().decode(body);
  return text === null || isEncryptedNote(text) ? null : text;
}

/** The page's ```list blocks, over the pages and links a visitor may follow: a page as it was published, a link's note as it is. */
async function drawLists(store, { root }, markdown, selfPath, entries, member) {
  const byPath = new Map();
  for (const entry of entries) if (!byPath.has(entry.objectKey)) byPath.set(entry.objectKey, entry);
  const href = ({ kind, href: to }) => (kind === "route" ? websiteHrefFor(to) : to);
  const withHref = (row) => ({ ...row, href: byPath.has(row.path) ? href(byPath.get(row.path)) : null, ...(Array.isArray(row.children) ? { children: row.children.map(withHref) } : {}) });
  return await renderEvaluatedListBlocks(markdown, async (config) => {
    const wanted = [...byPath.values()].filter((entry) => (entry.audience === "public" || member) && listable(config, entry.objectKey, selfPath));
    if (wanted.length > MAX_LISTED) throw new Error("folder list candidate limit exceeded");
    const notes = siteNotes(store, root, wanted.map(({ objectKey }) => objectKey));
    const facts = wanted.flatMap(({ kind, objectKey, copy }) => {
      const text = kind === "route" ? store.site.copy(copy) : wordsNow(store, root, objectKey);
      if (text === null) return [];
      return [{ path: objectKey, updatedAt: notes.get(objectKey)?.uploaded ?? null, properties: noteProperties(text), inlineTags: inlineTags(text), heading: noteHeading(text) }];
    });
    const selection = selectListRows(config, facts, { selfPath });
    return { ...selection, rows: selection.rows.map(withHref) };
  });
}

function listable(config, path, selfPath) {
  if (path === selfPath || !isNotePath(path) || !path.startsWith(`${config.from}/`)) return false;
  const rest = path.slice(config.from.length + 1);
  return !rest.split("/").some((segment) => segment.startsWith(".")) && (listLoadsSubfolders(config) || !rest.includes("/"));
}

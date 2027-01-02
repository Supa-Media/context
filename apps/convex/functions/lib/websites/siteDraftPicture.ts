/**
 * The page a site would show after Publish, drawn before it is published —
 * `site: { action: "screenshot", page, unpublished: true }`.
 *
 * _Asked for by the owner, 2026-12-31: "can it render before publishing?"_ A
 * screenshot showed only the live page, so a mistake was seen by visitors
 * before it was seen by whoever made it.
 *
 *  - **Nothing gets an address.** The page is made into one document here,
 *    handed to the gateway and from there to the browser, which draws it where
 *    the page would be. No link, token or copy is left behind.
 *  - **Nobody reads more than they could.** Only an owner's or editor's
 *    connection gets here, and the saved files are read at the publication
 *    clearance, as a site check reads them: what that clearance holds back is
 *    missing from the picture as it would be from the site.
 *  - **It is the page Publish would serve**, drawn by the same code from the
 *    same scan, its own layouts and stylesheets included.
 */

import { parseWebsitePage, previewImageField, rawHtmlShown, websiteFileAddressAlias, websiteRouteLookupKey } from "@context/shared";
import type { WebsiteRouteStatus } from "@context/shared";
import { parseNote } from "@context/shared/src/notePage/markdown";
import { draftDocumentHtml } from "@context/shared/src/siteDesign/document";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { siteLinkCatalog } from "./linkCatalog";
import { designNotesFor, type DesignNote } from "./design";
import { folderListFor, folderPagesUnder } from "../../../../../packages/website/src/folders";
import type { WebsiteLinkCatalogEntry } from "../../../../../packages/website/src/links";
import { releasedTexts } from "./lists";
import { PUBLICATION_CLEARANCE } from "./publication";
import { renderWebsitePage } from "./resolver";
import { scanWebsiteRoutes } from "./routes";

type Snapshot = Awaited<ReturnType<typeof scanWebsiteRoutes>>;

/** The most parts of a page one answer names; the gateway photographs the first three and names the rest. */
export const MAX_CHANGED_PARTS = 12;

export interface SiteDraftPicture {
  url: string;
  address: string;
  revision: number | null;
  /** The whole page as one document, for the browser alone. */
  html: string;
  /** The saved version this is a picture of, as a check or status names it. */
  draft: string;
  /** Where the page differs from the published one: headings, "" for its top. Empty when nothing does. */
  changed: string[];
  /** HTML in the note that visitors would read as words. */
  shownAsText: string[];
}

/** A page's text cut at its headings, outside code: `[heading, text]`, "" for what comes before the first. */
function partsOf(body: string): Array<[string, string]> {
  const parts: Array<[string, string]> = [["", ""]];
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? null;
    if (mark !== null) {
      if (fence === null) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    }
    const heading = fence === null && mark === null ? /^#{1,6}\s+(.+?)\s*#*$/.exec(line) : null;
    if (heading !== null) parts.push([plainHeading(heading[1]!), ""]);
    parts[parts.length - 1]![1] += `${line}\n`;
  }
  return parts.filter(([heading, text]) => heading !== "" || text.trim() !== "");
}

/** A heading's words as the page shows them: read by the reader that draws the page. */
function plainHeading(text: string): string {
  const block = parseNote(`## ${text}`).blocks[0];
  const words = block?.kind === "heading" ? block.content.map((run) => run.text).join("") : text;
  return words.trim().slice(0, 200);
}

/** The parts of `next` that `before` did not have as they are now; `null` before is a page nobody has published. */
export function changedParts(before: string | null, next: string): string[] {
  if (before === null) return [""];
  const was = new Set(partsOf(parseWebsitePage(before).body).map((part) => part.join("\n").trim()));
  const now = partsOf(parseWebsitePage(next).body);
  const changed = now.flatMap((part, index) => (was.has(part.join("\n").trim()) ? [] : [index === 0 ? "" : part[0]]));
  // Only the front matter moved, or something was taken out: the page from its top.
  if (changed.length === 0) return before === next ? [] : [""];
  return [...new Set(changed)].slice(0, MAX_CHANGED_PARTS);
}

const isDesign = (status: WebsiteRouteStatus): status is WebsiteRouteStatus & { code: DesignNote["role"] } =>
  status.status === "live" && (status.code === "frame" || status.code === "layout" || status.code === "style");

/** The saved page at `page`, drawn as Publish would, or why there is none to draw. */
export async function siteDraftPictureFor(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  page: string,
  draftOf: (snapshot: Snapshot) => Promise<string>,
): Promise<SiteDraftPicture | { message: string }> {
  const facts = await ctx.runQuery(internal.functions.websites.siteFacts, { workspaceId });
  if (facts === null) return { message: "There is no website here." };
  const snapshot = await scanWebsiteRoutes(ctx, workspaceId, PUBLICATION_CLEARANCE, { publication: true });
  const wanted = page.trim() === "" ? "/" : page.trim().replace(/(.)\/+$/, "$1");
  const at = (address: string | null) =>
    address === null
      ? undefined
      : snapshot.statuses.find(
          (status) => status.routePath !== null && websiteRouteLookupKey(status.routePath) === websiteRouteLookupKey(address),
        );
  const status = at(wanted) ?? at(websiteFileAddressAlias(wanted));
  const text = snapshot.pages.find((saved) => saved.objectKey === status?.objectKey)?.markdown;
  if (status === undefined || status.routePath === null || text === undefined) {
    return { message: `No saved page has the address ${wanted}. A site check lists the addresses.` };
  }
  if (status.status === "problem" || status.title === null) {
    return { message: `${status.objectKey} cannot be drawn yet: ${status.problems.map((problem) => problem.message).join(" ") || "it has a problem"}` };
  }

  // An HTML page is all design: without one, there is no page to draw.
  if (status.code === "html" && !facts.designs) {
    return { message: `${status.objectKey} is an HTML page, and this workspace's plan does not draw those.` };
  }

  // Counted against the hour's budget, and refused for a site that is off, only once there is a page to draw.
  const target = await ctx.runMutation(internal.functions.websites.siteShotTarget, {
    workspaceId,
    page: status.routePath,
    unpublished: true,
  });
  if ("message" in target) return target;

  const texts = new Map(snapshot.pages.map((saved) => [saved.objectKey, saved.markdown]));
  const etags = new Map(snapshot.indexed.map((route) => [route.objectKey, route.sourceEtag]));
  const notes: DesignNote[] = facts.designs
    ? snapshot.statuses.filter(isDesign).map((note) => ({
        objectKey: note.objectKey,
        role: note.code,
        sourceEtag: etags.get(note.objectKey)!,
        audience: note.audience,
      }))
    : [];
  const member = status.audience === "members";
  const parsed = parseWebsitePage(text);
  const catalog = await siteLinkCatalog(ctx, workspaceId);
  const routes: WebsiteLinkCatalogEntry[] = snapshot.statuses.flatMap((route) =>
    route.status === "live" && route.routePath !== null
      ? [{ kind: "route" as const, objectKey: route.objectKey, href: route.routePath, audience: route.audience, sourceEtag: etags.get(route.objectKey) ?? null }]
      : [],
  );
  const view = await renderWebsitePage(ctx, {
    workspaceId,
    handle: facts.handle,
    objectKey: status.objectKey,
    body: folderListFor(status.objectKey, text, parsed.body, folderPagesUnder(snapshot.statuses, status.routePath, member)),
    viewerAudience: member ? "members" : "public",
    design: { notes, text, html: status.code === "html", texts },
    catalog: { entries: [...routes, ...catalog.entries.filter((entry) => entry.kind === "share")], ownedHosts: catalog.ownedHosts },
    page: {
      kind: "page",
      siteName: facts.siteName,
      routePath: status.routePath,
      audience: status.audience,
      title: status.title,
      description: status.description,
      ...previewImageField(text),
      markdown: "",
      navigation: snapshot.statuses
        .filter((route) => route.status === "live" && route.audience === "public" && route.nav !== null && route.routePath !== null && route.title !== null)
        .sort((left, right) => left.nav! - right.nav! || left.routePath!.localeCompare(right.routePath!))
        .map((route) => ({ routePath: route.routePath!, title: route.title! })),
    },
  });
  if (view.kind !== "page" || view.incomplete === true) {
    return { message: "The saved page could not be drawn just now. Try again in a minute, or run a site check." };
  }

  const published = new Map(facts.published.map((row) => [row.objectKey, row]));
  const row = published.get(status.objectKey);
  const before = row === undefined ? null : ((await releasedTexts(ctx, workspaceId, [row])).get(status.objectKey) ?? null);
  const drawnWith = designNotesFor(notes, status.code === "html" ? null : parsed.layout, member ? "members" : "public");
  const redesigned = drawnWith.some((note) => published.get(note.objectKey)?.sourceEtag !== note.sourceEtag);
  const parts = changedParts(before, text);
  return {
    ...target,
    html: draftDocumentHtml(view, facts.handle),
    draft: await draftOf(snapshot),
    // A change of look is the whole page's, so its top comes first.
    changed: redesigned ? [...new Set(["", ...parts])].slice(0, MAX_CHANGED_PARTS) : parts,
    shownAsText: status.code === undefined ? rawHtmlShown(parsed.body) : [],
  };
}

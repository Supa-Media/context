/** Public website route resolution and final bucket-source verification. */

import { getAuthUserId } from "../signedIn";
import { ConvexError } from "convex/values";
import {
  buildWebsiteRouteStatuses,
  isWebsiteRootKey,
  normalizeNotePath,
  parseWebsitePage,
  stripWebsiteCast,
  stripWebsiteJoin,
  websiteFileAddressAlias,
  previewImageField,
  websiteRouteLookupKey,
  type ResolvedWebsiteAddress,
  type ResolvedWebsitePage,
  type WebsiteDesign,
  type WebsiteNavigationItem,
  type WebsiteRouteAudience,
} from "@context/shared";
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../../../_generated/server";
import { findName } from "../nameClaims";
import { isEncryptedNote } from "../noteEncryption";
import { shortLinkTokenHandler } from "../shares/shortLinks";
import { hasWorkspaceMembership } from "../shares/standing";
import { shortLinkSlugFrom } from "../shareSlug";
import { websiteTextRestricts } from "./changes";
import {
  rewriteWebsiteLinks,
  websiteReferencedSharePaths,
  type WebsiteLinkOptions,
} from "./links";
import { renderPublicWebsiteLists } from "./lists";
import { probeWebsitePage } from "./probe";
import { PUBLICATION_CLEARANCE } from "./publication";
import { readPublishedEmoji } from "./emoji";
import { pagePictures } from "./images";
import { readableSharePaths } from "./shareReadability";
import { folderListFor, folderPagesUnder, routeStatusKey, type FolderPage } from "./folders";
import { pageDesign } from "./bakedDesign";
import { siteDesignsAllowed, type DesignNote } from "./design";
import { siteLinkCatalog, type WebsiteLinkCatalog } from "./linkCatalog";
import { siteNoteNow } from "./siteNotes";

type SiteShell = {
  siteName: string;
  navigation: WebsiteNavigationItem[];
};

export type WebsiteResolutionPlan =
  | ({ kind: "unavailable" } & {
      siteName: string | null;
      navigation: WebsiteNavigationItem[];
    })
  | ({ kind: "authentication_required"; signInPath: string } & SiteShell)
  | ({
      /** No scan has ever landed: read the page's own file instead. */
      kind: "probe";
      workspaceId: Id<"workspaces">;
      routePath: string;
      viewer: "anonymous" | "member" | "other";
    } & SiteShell)
  | ({
      kind: "read";
      workspaceId: Id<"workspaces">;
      objectKey: string;
      sourceEtag: string;
      routePath: string;
      audience: WebsiteRouteAudience;
      title: string;
      description: string | null;
      viewerAudience: WebsiteRouteAudience;
      /**
       * False while an unpublished change may have narrowed a route. The
       * last release is then not served in place of an unreadable source:
       * nothing can say the page is still meant to be published.
       */
      releaseFallback: boolean;
      releaseId?: string;
      releasePageId?: string;
      /** The notes a `folder:` line on this page published, listed under it. */
      folderPages?: FolderPage[];
      /** Set when the page is an all-HTML page (`about.html.md`). */
      code?: "html";
      /** The site's published layouts and stylesheets, when its plan draws them. */
      designNotes?: DesignNote[];
      /** Set when the site has a members-only page, layout or stylesheet, so a signed-in member may be shown more. */
      memberParts?: true;
    } & SiteShell);

const NO_SITE: Extract<WebsiteResolutionPlan, { kind: "unavailable" }> = {
  kind: "unavailable",
  siteName: null,
  navigation: [],
};

function unavailable(
  shell: SiteShell,
): Extract<WebsiteResolutionPlan, { kind: "unavailable" }> {
  return {
    kind: "unavailable",
    siteName: shell.siteName,
    navigation: shell.navigation,
  };
}

export function normalizedHandle(raw: string): string | null {
  const value = raw.replace(/^@/, "").toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(value) ? value : null;
}

/** Canonical decoded route path; query strings and encoded ambiguity stay out. */
export function normalizedRoutePath(raw: string): string | null {
  if (
    !raw.startsWith("/") ||
    raw.length > 1024 ||
    /[\u0000-\u001f\u007f\\?#%]/.test(raw)
  ) {
    return null;
  }
  const withoutTrailing = raw === "/" ? raw : raw.replace(/\/+$/, "");
  if (withoutTrailing === "/") return "/";
  const segments = withoutTrailing.slice(1).split("/");
  if (
    segments.some(
      (segment) =>
        segment.length === 0 ||
        segment === "." ||
        segment === ".." ||
        segment.startsWith("."),
    )
  ) {
    return null;
  }
  return withoutTrailing.normalize("NFC");
}

function signInPath(handle: string, routePath: string): string {
  const destination = `/@${handle}${routePath === "/" ? "/" : routePath}`;
  return `/login?next=${encodeURIComponent(destination)}`;
}

function compareNavigation(
  left: { nav: number; routePath: string },
  right: { nav: number; routePath: string },
): number {
  return left.nav - right.nav || left.routePath.localeCompare(right.routePath);
}

/**
 * context.lc writes `/Summer Camp` as `/summer-camp` before anything looks it up (`cleanUrls.cjs`), so a page opens at that
 * address too, when nothing is published there itself. Two pages that clean to one address open at neither, and a named
 * share keeps its address (`addresses.ts` opens it there, so its card and its visits are the share's).
 */
async function pagesCleaningTo(ctx: QueryCtx, indexed: Doc<"websiteRouteIndex">[], handle: string, routePath: string) {
  const clean = normalizeNotePath(routePath);
  const pages = clean === null ? [] : indexed.filter((row) => row.status === "live" && row.routePath !== null && normalizeNotePath(row.routePath) === clean);
  const slug = pages.length === 0 || routePath.slice(1).includes("/") ? null : shortLinkSlugFrom(routePath.slice(1));
  return slug !== null && (await shortLinkTokenHandler(ctx, { handle, slug })) !== null ? [] : pages;
}

/** Database-only half: every refusal is decided before a bucket credential opens. */
export async function websiteResolutionPlanHandler(
  ctx: QueryCtx,
  args: {
    handle: string;
    routePath: string;
    actorUserId: Id<"users"> | null;
  },
): Promise<WebsiteResolutionPlan> {
  const handle = normalizedHandle(args.handle);
  const routePath = normalizedRoutePath(args.routePath);
  if (handle === null || routePath === null) return NO_SITE;

  const claim = await findName(ctx, handle);
  if (claim?.workspaceId === undefined) return NO_SITE;
  const workspace = await ctx.db.get(claim.workspaceId);
  if (workspace === null) return NO_SITE;
  const state = await ctx.db
    .query("websiteStates")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
    .unique();
  if (state?.state !== "enabled") return NO_SITE;

  // An absent reconciled generation means no complete bucket snapshot has
  // ever landed, so there are no rows to consult. Otherwise the rows are what
  // was last published, less anything restricted since: a page is served
  // only if they hold it, and `resolveWebsitePageHandler` re-checks the live
  // bytes for a restriction before serving the published copy.
  const member =
    args.actorUserId !== null &&
    (await hasWorkspaceMembership(ctx, workspace._id, args.actorUserId));
  const probe = (shell: SiteShell): WebsiteResolutionPlan => ({
    kind: "probe",
    ...shell,
    workspaceId: workspace._id,
    routePath,
    viewer: member ? "member" : args.actorUserId === null ? "anonymous" : "other",
  });
  if (state.routeReconciledGeneration === undefined) {
    return probe({ siteName: workspace.displayName, navigation: [] });
  }
  const fresh = state.routeGeneration === state.routeReconciledGeneration;
  const restrictionPending =
    !fresh && state.routeUnsafeGeneration !== undefined;

  const indexed = await ctx.db
    .query("websiteRouteIndex")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
    .collect();
  const navigation = indexed
    .filter(
      (
        row,
      ): row is typeof row & {
        nav: number;
        routePath: string;
        title: string;
      } =>
        row.status === "live" &&
        row.audience === "public" &&
        row.nav !== null &&
        row.routePath !== null &&
        row.title !== null,
    )
    .sort(compareNavigation)
    .map(({ routePath: itemPath, title }) => ({
      routePath: itemPath,
      title,
    }));
  const shell: SiteShell = {
    siteName: workspace.displayName,
    navigation: restrictionPending ? [] : navigation,
  };
  const claimantsOf = (path: string) => {
    const lookupKey = websiteRouteLookupKey(path);
    return indexed.filter((row) => row.lookupKey === lookupKey);
  };
  // `/index` names `index.md` by its file; it opens the page at `/`.
  let claimants = claimantsOf(routePath);
  const alias = websiteFileAddressAlias(routePath);
  if (claimants.length === 0 && alias !== null) claimants = claimantsOf(alias);
  if (claimants.length === 0) claimants = await pagesCleaningTo(ctx, indexed, handle, routePath);
  const matches = claimants.filter((row) => row.status === "live");
  // A page nobody has published yet is not on the site, however complete
  // its file is: edits wait for Publish.
  if (matches.length !== 1) return unavailable(shell);
  const route = matches[0]!;
  if (route.routePath === null || route.title === null)
    return unavailable(shell);
  const designs = await siteDesignsAllowed(ctx, workspace._id);
  // An HTML page is all design: without one, there is no page to draw.
  if (route.code === "html" && !designs) return unavailable(shell);
  const designNotes: DesignNote[] = designs
    ? indexed.flatMap((row) =>
        row.status === "live" && (row.code === "frame" || row.code === "layout" || row.code === "style")
          ? [
              {
                objectKey: row.objectKey,
                role: row.code,
                sourceEtag: row.sourceEtag,
                audience: row.audience,
                ...(row.releaseId === undefined ? {} : { releaseId: row.releaseId }),
                ...(row.releasePageId === undefined ? {} : { releasePageId: row.releasePageId }),
              },
            ]
          : [],
      )
    : [];
  if (route.audience === "members") {
    if (args.actorUserId === null) {
      return {
        kind: "authentication_required",
        ...shell,
        signInPath: signInPath(handle, route.routePath),
      };
    }
    if (!member) {
      return unavailable(shell);
    }
  }

  return {
    kind: "read",
    ...shell,
    workspaceId: workspace._id,
    objectKey: route.objectKey,
    sourceEtag: route.sourceEtag,
    routePath: route.routePath,
    audience: route.audience,
    title: route.title,
    description: route.description,
    viewerAudience: member ? "members" : "public",
    releaseFallback: !restrictionPending,
    ...(route.releaseId === undefined ? {} : { releaseId: route.releaseId }),
    ...(route.releasePageId === undefined
      ? {}
      : { releasePageId: route.releasePageId }),
    ...(route.code === "html" ? { code: "html" as const } : {}),
    ...(designNotes.length === 0 ? {} : { designNotes }),
    ...(indexed.some((row) => row.status === "live" && row.audience === "members") ? { memberParts: true as const } : {}),
    /*
      Withheld while a restriction may be pending, for the reason the menu is:
      a title in the list is a claim that the note is still on the site.
    */
    ...(restrictionPending
      ? {}
      : folderPageField(folderPagesUnder(indexed, route.routePath, member))),
  };
}

function folderPageField(pages: FolderPage[]): { folderPages?: FolderPage[] } {
  return pages.length === 0 ? {} : { folderPages: pages };
}

function errorCode(error: unknown): string | null {
  if (!(error instanceof ConvexError)) return null;
  const data = error.data;
  if (typeof data !== "object" || data === null || !("code" in data)) {
    return null;
  }
  return typeof data.code === "string" ? data.code : null;
}

/**
 * A token that changes whenever what an enabled site serves may have: a
 * Publish, a restriction applied without one, or one pending. A save alone
 * does not move it, because a save alone changes nothing a visitor sees. An
 * open page subscribes to it and fetches itself again when it moves, and the
 * homepage's cached copy is keyed by it. Null for an unknown or disabled
 * site, the same answer for both.
 */
export async function siteRevisionHandler(
  ctx: QueryCtx,
  args: { handle: string },
): Promise<string | null> {
  const handle = normalizedHandle(args.handle);
  if (handle === null) return null;
  const claim = await findName(ctx, handle);
  if (claim?.workspaceId === undefined) return null;
  const state = await ctx.db
    .query("websiteStates")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", claim.workspaceId!))
    .unique();
  if (state?.state !== "enabled") return null;
  const restrictionPending =
    state.routeUnsafeGeneration !== undefined &&
    state.routeGeneration !== state.routeReconciledGeneration;
  return [
    state.siteRevision ?? 0,
    state.publishedReleaseId ?? "unpublished",
    state.routeReconciledGeneration === undefined ? "unscanned" : "scanned",
    ...(restrictionPending ? ["pending"] : []),
  ].join(":");
}

/** Public action: re-check the exact indexed source before returning content. */
export async function resolveWebsitePageHandler(
  ctx: ActionCtx,
  args: { handle: string; routePath: string },
): Promise<ResolvedWebsitePage> {
  const actorUserId = (await getAuthUserId(ctx)) as Id<"users"> | null;
  return await resolveWebsitePageAs(ctx, args, actorUserId);
}

/**
 * The same resolution for a stated viewer. A link preview passes `null`, so
 * what a crawler is told is what an anonymous visitor is shown, whatever
 * credentials arrived with the request.
 */
export async function resolveWebsitePageAs(
  ctx: ActionCtx,
  args: { handle: string; routePath: string },
  actorUserId: Id<"users"> | null,
  /** What draws a page every check has passed; a link preview draws less of it. */
  render: typeof renderWebsitePage = renderWebsitePage,
): Promise<ResolvedWebsitePage> {
  const plan = await ctx.runQuery(
    internal.functions.websites.websiteResolutionPlan,
    { ...args, actorUserId },
  );
  if (plan.kind === "probe") return await resolveFromBucket(ctx, plan, args.handle, render);
  if (plan.kind !== "read") return plan;
  const sourceUnavailable = unavailable({
    siteName: plan.siteName,
    navigation: plan.navigation,
  });
  const restrictedUnavailable = unavailable({
    siteName: plan.siteName,
    navigation: [],
  });

  // Read at the publication clearance: a page `privacy.md` no longer
  // publishes is not found here, which is the restriction branch below.
  let result;
  try {
    result = (await siteNoteNow(ctx, plan.workspaceId, plan.objectKey, plan.sourceEtag)) ?? await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId: plan.workspaceId,
      ...PUBLICATION_CLEARANCE,
      operation: { kind: "read", path: plan.objectKey, forward: "never" },
    });
  } catch (error) {
    if (errorCode(error) === "FILE_NOT_FOUND") {
      await ctx.runMutation(internal.functions.websites.invalidateRouteIndex, {
        workspaceId: plan.workspaceId,
        unsafe: true,
      });
      return restrictedUnavailable;
    }
    // The note could not be read: that says nothing about whether the page is
    // still published, so an answer without it is `incomplete`, never kept.
    return (
      (await resolveReleasedPage(ctx, plan, args.handle, render).catch(() => null)) ??
      { ...sourceUnavailable, incomplete: true }
    );
  }
  if (result.kind !== "file") {
    await ctx.runMutation(internal.functions.websites.invalidateRouteIndex, {
      workspaceId: plan.workspaceId,
      unsafe: true,
    });
    return (
      (await resolveReleasedPage(ctx, plan, args.handle, render).catch(() => null)) ??
      sourceUnavailable
    );
  }
  // Edited since it was published: that is ordinary, and waits for Publish.
  // The live bytes are read only to learn whether they now restrict the page.

  // A note a `folder:` line published is checked under the key its address
  // implies, so the compiler that placed it re-derives the same route.
  const statuses = buildWebsiteRouteStatuses([
    { objectKey: routeStatusKey(plan.objectKey, plan.routePath), markdown: result.text },
  ], { code: isWebsiteRootKey(plan.objectKey) });
  const status = statuses[0];
  const parsed = parseWebsitePage(result.text);
  if (result.encrypted) {
    await ctx.runMutation(internal.functions.websites.invalidateRouteIndex, {
      workspaceId: plan.workspaceId,
      unsafe: true,
    });
    return restrictedUnavailable;
  }
  // Only a narrowing counts: a members page made public is a widening, and
  // it waits for Publish like any other edit.
  if (
    status?.status === "draft" ||
    (status?.status === "live" &&
      (status.routePath !== plan.routePath ||
        (plan.audience === "public" && status.audience !== "public")))
  ) {
    await ctx.runMutation(internal.functions.websites.invalidateRouteIndex, {
      workspaceId: plan.workspaceId,
      unsafe: true,
    });
    return restrictedUnavailable;
  }
  if (
    status?.status !== "live" ||
    status.title === null ||
    parsed.problems.length > 0
  ) {
    // Unpublishable and restricted are not alternatives: one save can be
    // both, and the release this would otherwise fall back to is then a
    // public copy of the page whose own bytes have just asked to stop being
    // public. The branch above catches a restriction the status can carry;
    // this catches one it cannot, because any other flaw in the page outranks
    // both controls in the status.
    //
    // A page the index already holds as members-only reached this line
    // through the membership gate, so its release is not a wider audience and
    // the autosave grace still applies to it. Ciphertext is different: it is
    // a restriction at any audience, and its release is the plaintext.
    const restricted =
      isEncryptedNote(result.text) ||
      (plan.audience === "public" && websiteTextRestricts(result.text));
    if (restricted) {
      await ctx.runMutation(internal.functions.websites.invalidateRouteIndex, {
        workspaceId: plan.workspaceId,
        unsafe: true,
      });
      return restrictedUnavailable;
    }
    return (
      (await resolveReleasedPage(ctx, plan, args.handle, render).catch(() => null)) ??
      sourceUnavailable
    );
  }

  // The live bytes still publish this page. Unchanged since Publish, they are
  // the published copy; changed, the copy Publish kept is served instead.
  if (result.etag !== plan.sourceEtag) {
    const released = await resolveReleasedPage(ctx, plan, args.handle, render, true).catch(() => "failed" as const);
    if (released === "failed") return { ...sourceUnavailable, incomplete: true };
    return released ?? sourceUnavailable;
  }
  return await render(ctx, {
    workspaceId: plan.workspaceId,
    handle: args.handle,
    objectKey: plan.objectKey,
    body: folderListFor(plan.objectKey, result.text, parsed.body, plan.folderPages ?? []),
    viewerAudience: plan.viewerAudience,
    design: { notes: plan.designNotes ?? [], text: result.text, html: plan.code === "html", kept: plan.releaseFallback },
    page: {
      kind: "page",
      siteName: plan.siteName,
      routePath: plan.routePath,
      audience: plan.audience,
      title: status.title,
      description: status.description,
      ...previewImageField(result.text),
      markdown: "",
      navigation: plan.navigation,
    },
  });
}

/**
 * The page as it was published. Served whenever the live bytes still publish
 * it, and in place of a malformed or temporarily unreadable save.
 */
async function resolveReleasedPage(
  ctx: ActionCtx,
  plan: Extract<WebsiteResolutionPlan, { kind: "read" }>,
  handle: string,
  render: typeof renderWebsitePage,
  /** The live bytes were read and still publish the page. */
  sourceVerified = false,
): Promise<ResolvedWebsitePage | null> {
  if (
    (!plan.releaseFallback && !sourceVerified) ||
    plan.releaseId === undefined ||
    plan.releasePageId === undefined
  ) {
    return null;
  }
  const released = await ctx.runAction(
    internal.functions.files.runFileOperation,
    {
      workspaceId: plan.workspaceId,
      scope: "private",
      grantedNames: [],
      operation: {
        kind: "readWebsiteRelease",
        pages: [
          {
            releaseId: plan.releaseId,
            pageId: plan.releasePageId,
            path: plan.objectKey,
          },
        ],
      },
    },
  );
  const page =
    released.kind === "websiteReleasePages"
      ? released.results[0]
      : undefined;
  if (page?.outcome !== "read") return null;
  const parsed = parseWebsitePage(page.text);
  const status = buildWebsiteRouteStatuses([
    { objectKey: routeStatusKey(plan.objectKey, plan.routePath), markdown: page.text },
  ], { code: isWebsiteRootKey(plan.objectKey) })[0];
  if (
    isEncryptedNote(page.text) ||
    status?.status !== "live" ||
    status.routePath !== plan.routePath ||
    status.audience !== plan.audience ||
    status.title !== plan.title ||
    status.description !== plan.description ||
    parsed.problems.length > 0
  ) {
    return null;
  }
  return await render(ctx, {
    workspaceId: plan.workspaceId,
    handle,
    objectKey: plan.objectKey,
    body: folderListFor(plan.objectKey, page.text, parsed.body, plan.folderPages ?? []),
    viewerAudience: plan.viewerAudience,
    design: { notes: plan.designNotes ?? [], text: page.text, html: plan.code === "html", kept: plan.releaseFallback },
    page: {
      kind: "page",
      siteName: plan.siteName,
      routePath: plan.routePath,
      audience: plan.audience,
      title: plan.title,
      description: plan.description,
      ...previewImageField(page.text),
      markdown: "",
      navigation: plan.navigation,
    },
  });
}

/**
 * Serve an address the index has no live claimant for from the page's own
 * file, gated by the audience those bytes declare.
 */
async function resolveFromBucket(
  ctx: ActionCtx,
  plan: Extract<WebsiteResolutionPlan, { kind: "probe" }>,
  rawHandle: string,
  render: typeof renderWebsitePage,
): Promise<ResolvedWebsitePage> {
  const shell = { siteName: plan.siteName, navigation: plan.navigation };
  const found = await probeWebsitePage(ctx, plan);
  if (found === null) return unavailable(shell);
  const { status } = found;
  if (status.audience === "members" && plan.viewer !== "member") {
    return plan.viewer === "anonymous"
      ? {
          kind: "authentication_required",
          ...shell,
          signInPath: signInPath(normalizedHandle(rawHandle)!, status.routePath),
        }
      : unavailable(shell);
  }
  return await render(ctx, {
    workspaceId: plan.workspaceId,
    handle: rawHandle,
    objectKey: found.objectKey,
    body: parseWebsitePage(found.text).body,
    viewerAudience: plan.viewer === "member" ? "members" : "public",
    page: {
      kind: "page",
      ...shell,
      routePath: status.routePath,
      audience: status.audience,
      title: status.title,
      description: status.description,
      ...previewImageField(found.text),
      markdown: "",
    },
  });
}

/** Lists, link rewriting and share checks: the same for every served page. */
export async function renderWebsitePage(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    handle: string;
    objectKey: string;
    body: string;
    viewerAudience: WebsiteRouteAudience;
    page: Extract<ResolvedWebsitePage, { kind: "page" }>;
    /**
     * The site's published code notes and the served text, for its design; `kept` when no restriction is pending, so the release's kept design may
     * be drawn; `texts` and `catalog` are the saved site's, for a page not published yet.
     */
    design?: { notes: DesignNote[]; text: string; html: boolean; kept?: boolean; texts?: ReadonlyMap<string, string> };
    catalog?: WebsiteLinkCatalog;
  },
): Promise<ResolvedWebsitePage> {
  // The look Publish kept, or rebuilt from the live notes where it kept none
  // that still matches (`bakedDesign.ts`). A failure to read either is
  // `incomplete`: the page is answered without its look, and never kept at the
  // edge as if that were the site.
  const designing: Promise<{ design: WebsiteDesign | null } | "failed"> =
    args.design === undefined || (args.design.notes.length === 0 && !args.design.html)
      ? Promise.resolve({ design: null })
      : pageDesign(ctx, args.workspaceId, args.objectKey, args.viewerAudience, args.design);
  // An HTML page's words are its HTML; its prose is notes, never published.
  if (args.design?.html === true) {
    const [drawn, assets] = await Promise.all([designing, pagePictures(ctx, args.workspaceId, args.page)]);
    if (drawn === "failed" || drawn.design === null) {
      return { ...args.page, ...assets, kind: "page", ...(drawn === "failed" ? { incomplete: true as const } : {}) };
    }
    return { ...args.page, ...assets, markdown: "", design: drawn.design };
  }
  const catalog = args.catalog ?? await siteLinkCatalog(ctx, args.workspaceId)
    .catch(() => ({ entries: [], ownedHosts: [] }));
  const linkOptions: WebsiteLinkOptions = {
    fromPath: args.objectKey,
    handle: normalizedHandle(args.handle)!,
    ownedHosts: catalog.ownedHosts,
    catalog: catalog.entries, ...(args.page.audience === "public" ? { publicRoutePath: args.page.routePath } : {}),
  };
  const withLists = await renderPublicWebsiteLists(ctx, {
    workspaceId: args.workspaceId,
    // A cast block scripts the homepage's demo cast, which only the homepage
    // plays (`websiteCast.ts`), and a join block places the homepage's
    // waitlist field (`websiteJoin.ts`); every served page is drawn without them.
    markdown: stripWebsiteJoin(stripWebsiteCast(args.body)),
    selfPath: args.objectKey,
    viewerAudience: args.viewerAudience,
    catalog: catalog.entries,
  });
  const readableShares = await readableSharePaths(
    ctx,
    args.workspaceId,
    websiteReferencedSharePaths(withLists, linkOptions),
  );

  const markdown = rewriteWebsiteLinks(withLists, linkOptions, readableShares);
  const [emoji, assets, drawn] = await Promise.all([
    readPublishedEmoji(ctx, args.workspaceId, [markdown]).catch(() => ({})),
    pagePictures(ctx, args.workspaceId, args.page, markdown),
    designing,
  ]);
  const design = drawn === "failed" ? null : drawn.design;
  return {
    ...args.page,
    markdown,
    ...(Object.keys(emoji).length > 0 ? { emoji } : {}),
    ...assets,
    ...(design === null ? {} : { design }),
    ...(drawn === "failed" ? { incomplete: true as const } : {}),
  };
}

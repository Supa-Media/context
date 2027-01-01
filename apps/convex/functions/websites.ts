/** Public and internal registrations for bucket-backed website routing. */

import { v } from "convex/values";
import { action, internalAction, internalQuery, query } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import {
  beginRouteReconciliationHandler,
  commitRouteReconciliationHandler,
  narrowRouteIndexHandler,
  invalidateRouteIndexHandler,
  recordRouteChangeHandler,
  reconcileWorkspaceHandler,
  websiteEverReconciledHandler,
  refreshRouteStatusesHandler,
  sweepRouteReconciliationHandler,
} from "./lib/websites/routes";
import { recordRouteChangeAtHandler } from "./lib/websites/routeChangeAt";
import {
  resolveWebsiteAddressHandler,
  websiteAddressPlanHandler,
  websiteAddressPreviewHandler,
} from "./lib/websites/addresses";
import {
  resolveWebsitePageHandler,
  siteRevisionHandler,
  websiteResolutionPlanHandler,
} from "./lib/websites/resolver";
import { homeSiteWorkspaceHandler, websiteSnapshot } from "./lib/websites/snapshot";
import { publishWebsiteHandler } from "./lib/websites/publish";
import {
  gatewaySiteHandler,
  gatewaySiteValidator,
  siteFactsHandler,
  siteFactsValidator,
} from "./lib/websites/agentSite";
import { websiteLinkCatalogHandler } from "./lib/websites/linkCatalog";
import { siteRoot } from "./lib/websites/siteRoot";
import { siteShotTargetHandler } from "./lib/websites/siteShots";
import { formSiteStartHandler } from "./lib/websites/agentSiteOn";
import { forgetKeptPagesHandler, keptVersionsHandler } from "./lib/websites/history";
import { siteIconHandler, siteIconPlanHandler } from "./lib/websites/siteIcon";
import {
  markWebsitePublicationEnsuredHandler,
  markWebsiteStarterEnsuredHandler,
  websitePublicationRepairNeededHandler,
  publicationRepairActorHandler,
  websiteStarterRepairNeededHandler,
} from "./lib/websites/state";

const problemValidator = v.object({ code: v.string(), message: v.string() });
const codeRoleValidator = v.union(
  v.literal("frame"),
  v.literal("layout"),
  v.literal("style"),
  v.literal("script"),
  v.literal("html"),
);
const designValidator = v.object({
  frame: v.union(v.string(), v.null()),
  template: v.union(v.string(), v.null()),
  css: v.string(),
  fonts: v.array(v.string()),
  base: v.optional(v.literal(false)),
});
const statusValidator = v.object({
  objectKey: v.string(),
  routePath: v.union(v.string(), v.null()),
  status: v.union(v.literal("live"), v.literal("draft"), v.literal("problem")),
  audience: v.union(v.literal("public"), v.literal("members")),
  title: v.union(v.string(), v.null()),
  description: v.union(v.string(), v.null()),
  nav: v.union(v.number(), v.null()),
  problems: v.array(problemValidator),
  code: v.optional(codeRoleValidator),
});
const indexedStatusValidator = v.object({
  ...statusValidator.fields,
  sourceEtag: v.string(),
  releaseId: v.optional(v.string()),
  releasePageId: v.optional(v.string()),
});
const keptPagesValidator = v.array(v.object({ path: v.string(), pageId: v.string() }));
const absentCopiesValidator = v.array(v.object({ releaseId: v.string(), pages: keptPagesValidator }));
const navigationValidator = v.array(
  v.object({ routePath: v.string(), title: v.string() }),
);
const authenticationRequiredValidator = v.object({
  kind: v.literal("authentication_required"),
  siteName: v.string(),
  navigation: navigationValidator,
  signInPath: v.string(),
});
const unavailableValidator = v.object({
  kind: v.literal("unavailable"),
  siteName: v.union(v.string(), v.null()),
  navigation: navigationValidator,
  incomplete: v.optional(v.literal(true)),
});
const resolvedPageValidator = v.union(
  v.object({
    kind: v.literal("page"),
    siteName: v.string(),
    routePath: v.string(),
    audience: v.union(v.literal("public"), v.literal("members")),
    title: v.string(),
    description: v.union(v.string(), v.null()),
    markdown: v.string(),
    navigation: navigationValidator,
    emoji: v.optional(v.record(v.string(), v.string())),
    images: v.optional(v.record(v.string(), v.string())),
    previewImage: v.optional(v.string()),
    favicon: v.optional(v.string()),
    design: v.optional(designValidator),
    incomplete: v.optional(v.literal(true)),
  }),
  authenticationRequiredValidator,
  unavailableValidator,
);
const resolvedAddressValidator = v.union(
  resolvedPageValidator,
  v.object({
    kind: v.literal("legacy_short_link"),
    handle: v.string(),
    slug: v.string(),
  }),
);
const addressPlanValidator = v.union(
  v.object({ kind: v.literal("website") }),
  v.object({
    kind: v.literal("legacy_short_link"),
    handle: v.string(),
    slug: v.string(),
  }),
  v.object({ kind: v.literal("unavailable") }),
);
const addressPreviewValidator = v.object({
  owned: v.boolean(),
  title: v.union(v.string(), v.null()),
});
const resolutionPlanValidator = v.union(
  authenticationRequiredValidator,
  unavailableValidator,
  v.object({
    kind: v.literal("probe"),
    siteName: v.string(),
    navigation: navigationValidator,
    workspaceId: v.id("workspaces"),
    routePath: v.string(),
    viewer: v.union(v.literal("anonymous"), v.literal("member"), v.literal("other")),
  }),
  v.object({
    kind: v.literal("read"),
    siteName: v.string(),
    navigation: navigationValidator,
    workspaceId: v.id("workspaces"),
    objectKey: v.string(),
    sourceEtag: v.string(),
    routePath: v.string(),
    audience: v.union(v.literal("public"), v.literal("members")),
    title: v.string(),
    description: v.union(v.string(), v.null()),
    viewerAudience: v.union(v.literal("public"), v.literal("members")),
    releaseFallback: v.boolean(),
    releaseId: v.optional(v.string()),
    releasePageId: v.optional(v.string()),
    code: v.optional(v.literal("html")),
    designNotes: v.optional(
      v.array(
        v.object({
          objectKey: v.string(),
          role: v.union(v.literal("frame"), v.literal("layout"), v.literal("style")),
          sourceEtag: v.string(),
          audience: v.union(v.literal("public"), v.literal("members")),
          releaseId: v.optional(v.string()),
          releasePageId: v.optional(v.string()),
        }),
      ),
    ),
    memberParts: v.optional(v.literal(true)),
    folderPages: v.optional(
      v.array(
        v.object({
          routePath: v.string(),
          title: v.string(),
          description: v.union(v.string(), v.null()),
        }),
      ),
    ),
  }),
);
const linkCatalogValidator = v.object({
  entries: v.array(
    v.object({
      kind: v.union(v.literal("route"), v.literal("share")),
      objectKey: v.string(),
      href: v.string(),
      audience: v.union(v.literal("public"), v.literal("members")),
      sourceEtag: v.union(v.string(), v.null()),
      releaseId: v.optional(v.string()),
      releasePageId: v.optional(v.string()),
    }),
  ),
  ownedHosts: v.array(v.string()),
});

export const resolvePage = action({
  args: { handle: v.string(), routePath: v.string() },
  returns: resolvedPageValidator,
  handler: resolveWebsitePageHandler,
});

export const siteRevision = query({
  args: { handle: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: siteRevisionHandler,
});

/**
 * The homepage's `website/` folder, every note it publishes, or `null` for
 * any other handle or a site that is off. See `lib/websites/snapshot.ts`.
 */
export const siteSnapshot = action({
  args: { handle: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      siteName: v.string(),
      revision: v.union(v.string(), v.null()),
      pages: v.array(
        v.object({ path: v.string(), routePath: v.string(), title: v.string(), markdown: v.string() }),
      ),
      emoji: v.record(v.string(), v.string()),
      images: v.record(v.string(), v.string()),
    }),
  ),
  handler: async (ctx, args) => await websiteSnapshot(ctx, { handle: args.handle }),
});

export const homeSiteWorkspace = internalQuery({
  args: { handle: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      workspaceId: v.id("workspaces"),
      siteName: v.string(),
      pages: v.array(
        v.object({
          objectKey: v.string(),
          routePath: v.string(),
          description: v.union(v.string(), v.null()),
          sourceEtag: v.string(),
          releaseId: v.optional(v.string()),
          releasePageId: v.optional(v.string()),
        }),
      ),
    }),
  ),
  handler: homeSiteWorkspaceHandler,
});

/**
 * The workspace icon a published site draws as its favicon, or `null`. Takes a
 * handle and nothing that could name an object; see `lib/websites/siteIcon.ts`.
 */
export const siteIcon = action({
  args: { handle: v.string() },
  returns: v.union(
    v.null(),
    v.object({ kind: v.literal("emoji"), emoji: v.string() }),
    v.object({ kind: v.literal("photo"), bytes: v.bytes(), contentType: v.string() }),
  ),
  handler: siteIconHandler,
});

export const siteIconPlan = internalQuery({
  args: { handle: v.string() },
  returns: v.union(
    v.null(),
    v.object({ kind: v.literal("emoji"), emoji: v.string() }),
    v.object({ kind: v.literal("photo"), workspaceId: v.id("workspaces"), leaf: v.string() }),
  ),
  handler: siteIconPlanHandler,
});

export const resolveAddress = action({
  args: {
    handle: v.string(),
    routePath: v.string(),
    legacySlug: v.optional(v.string()),
  },
  returns: resolvedAddressValidator,
  handler: resolveWebsiteAddressHandler,
});

export const websiteAddressPlan = internalQuery({
  args: {
    handle: v.string(),
    routePath: v.string(),
    legacySlug: v.optional(v.string()),
  },
  returns: addressPlanValidator,
  handler: websiteAddressPlanHandler,
});

export const previewAddress = internalQuery({
  args: {
    handle: v.string(),
    slug: v.string(),
    routePath: v.optional(v.string()),
  },
  returns: addressPreviewValidator,
  handler: websiteAddressPreviewHandler,
});

export const websiteResolutionPlan = internalQuery({
  args: {
    handle: v.string(),
    routePath: v.string(),
    actorUserId: v.union(v.id("users"), v.null()),
  },
  returns: resolutionPlanValidator,
  handler: websiteResolutionPlanHandler,
});

/** Where the website's folder is now, wherever it is nested (`lib/websites/siteRoot.ts`). Unfiltered. INTERNAL. */
export const siteRootNow = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.string(),
  handler: async (ctx, { workspaceId }) => await siteRoot(ctx.db, workspaceId),
});

export const websiteLinkCatalog = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: linkCatalogValidator,
  handler: websiteLinkCatalogHandler,
});

/**
 * Make what `website/` holds now the site visitors see. Owners and editors;
 * see `lib/websites/publish.ts`.
 */
export const publish = action({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({
    published: v.boolean(),
    problems: v.array(v.object({ path: v.string(), message: v.string() })),
  }),
  handler: publishWebsiteHandler,
});

/** The database half of an agent's site status; see `lib/websites/agentSite.ts`. */
export const siteFacts = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: siteFactsValidator,
  handler: siteFactsHandler,
});

/** What the website folder holds beside a form's page, for an agent turning the site on for it (`lib/websites/agentSiteOn.ts`). INTERNAL. */
export const formSiteStart = internalQuery({
  args: { workspaceId: v.id("workspaces"), form: v.string() },
  returns: v.object({ formFound: v.boolean(), others: v.number() }),
  handler: formSiteStartHandler,
});

/** The one public page an agent may have photographed, counted against the hour's budget. INTERNAL. */
export const siteShotTarget = internalMutation({
  args: { workspaceId: v.id("workspaces"), page: v.string(), unpublished: v.optional(v.boolean()) },
  returns: v.union(
    v.object({ url: v.string(), address: v.string(), revision: v.union(v.number(), v.null()) }),
    v.object({ message: v.string() }),
  ),
  handler: siteShotTargetHandler,
});

/** `/gateway/site`: status, check, publish, screenshot, history, domain and on for an owner's or editor's agent. INTERNAL. */
export const gatewaySite = internalAction({
  args: {
    hashedAccessToken: v.string(),
    expectedWorkspaceId: v.string(),
    action: v.string(),
    draft: v.optional(v.string()),
    path: v.optional(v.string()),
    revision: v.optional(v.number()),
    hostname: v.optional(v.string()),
    unpublished: v.optional(v.boolean()),
  },
  returns: gatewaySiteValidator,
  handler: gatewaySiteHandler,
});

export const refreshRouteStatuses = action({
  args: { workspaceId: v.id("workspaces") },
  returns: v.array(statusValidator),
  handler: refreshRouteStatusesHandler,
});

export const beginRouteReconciliation = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    enabledOnly: v.optional(v.boolean()),
    expectedGeneration: v.optional(v.number()),
  },
  returns: v.union(v.number(), v.null()),
  handler: beginRouteReconciliationHandler,
});

export const commitRouteReconciliation = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    generation: v.number(),
    routes: v.array(indexedStatusValidator),
    releaseId: v.optional(v.string()),
    enabledOnly: v.optional(v.boolean()),
    problemsOnlyIfUnpublished: v.optional(v.boolean()),
  },
  returns: v.object({
    committed: v.boolean(),
    cleanupReleaseIds: v.array(v.string()),
    absent: absentCopiesValidator,
  }),
  handler: commitRouteReconciliationHandler,
});

export const narrowRouteIndex = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    generation: v.number(),
    routes: v.array(indexedStatusValidator),
    restricted: v.array(v.string()),
    enabledOnly: v.optional(v.boolean()),
  },
  returns: v.object({
    previousReleaseId: v.union(v.string(), v.null()),
    absent: absentCopiesValidator,
  }),
  handler: narrowRouteIndexHandler,
});

/** The site's kept versions, newest first, for an agent's rollback. INTERNAL. */
export const siteVersions = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({
    publishedReleaseId: v.union(v.string(), v.null()),
    versions: v.array(
      v.object({ releaseId: v.string(), revision: v.number(), publishedAt: v.number(), pages: keptPagesValidator }),
    ),
  }),
  handler: keptVersionsHandler,
});

/** Take wiped pages out of a kept version; see `lib/websites/history.ts`. INTERNAL. */
export const forgetKeptPages = internalMutation({
  args: { workspaceId: v.id("workspaces"), releaseId: v.string(), paths: v.array(v.string()) },
  returns: v.null(),
  handler: forgetKeptPagesHandler,
});

export const invalidateRouteIndex = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    unsafe: v.optional(v.boolean()),
  },
  returns: v.boolean(),
  handler: invalidateRouteIndexHandler,
});

export const recordRouteChange = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    unsafe: v.optional(v.boolean()),
  },
  returns: v.boolean(),
  handler: recordRouteChangeHandler,
});

/** A change named by its paths, outside `website/` too: recorded only when it reaches the site. */
export const recordRouteChangeAt = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    paths: v.array(v.string()),
    unsafe: v.optional(v.boolean()),
  },
  returns: v.boolean(),
  handler: recordRouteChangeAtHandler,
});

export const websiteStarterRepairNeeded = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.boolean(),
  handler: websiteStarterRepairNeededHandler,
});

export const markWebsiteStarterEnsured = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.boolean(),
  handler: markWebsiteStarterEnsuredHandler,
});

export const websitePublicationRepairNeeded = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.boolean(),
  handler: websitePublicationRepairNeededHandler,
});

export const publicationRepairActor = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.union(v.null(), v.id("users")),
  handler: publicationRepairActorHandler,
});

export const markWebsitePublicationEnsured = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.boolean(),
  handler: markWebsitePublicationEnsuredHandler,
});

export const reconcileWorkspace = internalAction({
  args: {
    workspaceId: v.id("workspaces"),
    expectedGeneration: v.optional(v.number()),
    publish: v.optional(v.boolean()),
  },
  returns: v.boolean(),
  handler: reconcileWorkspaceHandler,
});

export const websiteEverReconciled = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.boolean(),
  handler: websiteEverReconciledHandler,
});

export const sweepRouteReconciliation = internalMutation({
  args: {},
  returns: v.number(),
  handler: sweepRouteReconciliationHandler,
});

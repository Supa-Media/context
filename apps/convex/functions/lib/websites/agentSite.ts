/**
 * A website, seen and published by an agent through its MCP connection
 * (`/gateway/site`, the gateway's `write_note` `site` argument).
 *
 * _Decided by the owner, 2026-10-03_: owners and editors may publish through
 * MCP, the same people who may press Publish in the app. Two things make it
 * safe to hand an agent:
 *
 *  - **A draft has a name.** `draft` is a fingerprint of exactly what Publish
 *    would release: every file the publication scan read, by path and etag.
 *    An agent checks a draft, then publishes *that draft*; a save that landed
 *    in between is a conflict, never a release of words nobody looked at.
 *  - **Nothing here widens what a site may show.** Status and publish read
 *    the folder at the publication clearance, as the Publish button does, and
 *    a conflict still applies every restriction the scan found, as every scan
 *    does. Only Publish widens, and this is the same Publish.
 */

import { ConvexError, v } from "convex/values";
import { SITES_DOMAIN, parseWebsitePage, rawHtmlShown } from "@context/shared";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../../../_generated/server";
import { APP_ORIGIN_ENV_VAR } from "../gatewayAuth";
import { PUBLICATION_CLEARANCE } from "./publication";
import { siteDesignsAllowed } from "./design";
import { commitPublicationSnapshot } from "./releases";
import { scanWebsiteRoutes } from "./routes";
import { siteCheckFor, type SiteCheck } from "./siteCheck";
import { siteDraftPictureFor } from "./siteDraftPicture";
import { siteHistoryFor, type SiteHistory } from "./siteHistory";
import { agentDomainValidator, type AgentDomain } from "./agentDomain";
import { siteVisits, visitsEnv, type SiteVisits } from "./siteVisits";
import { turnSiteOnForForm, type SiteOnAnswer } from "./agentSiteOn";

type Snapshot = Awaited<ReturnType<typeof scanWebsiteRoutes>>;

export interface PublishOutcome {
  published: boolean;
  problems: Array<{ path: string; message: string }>;
  /** Set when an expected draft was given and the folder no longer matches it. */
  conflict?: true;
  /** The draft that was released, or that the folder holds now. */
  draft?: string;
}

/** Every file the scan read, by path and etag, as 16 hex characters. */
export async function draftFingerprint(snapshot: Snapshot): Promise<string> {
  const lines = snapshot.indexed
    .map((route) => `${route.objectKey}\n${route.sourceEtag}`)
    .sort()
    .join("\n\n");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(lines));
  return [...new Uint8Array(digest)]
    .slice(0, 8)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** A save that lands mid-publish takes the fence; the press tries again. */
const ATTEMPTS = 3;

/**
 * Publish as `actorUserId`, already cleared as an owner or editor by the
 * caller. The console's Publish button and an agent's publish are this one
 * function, so neither can drift into a laxer second path.
 */
export async function publishWebsiteAs(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    actorUserId: Id<"users">;
    actorClientId?: string;
    expectedDraft?: string;
  },
): Promise<PublishOutcome> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const generation = await ctx.runMutation(
      internal.functions.websites.beginRouteReconciliation,
      { workspaceId: args.workspaceId, enabledOnly: true },
    );
    if (generation === null) {
      throw new ConvexError({
        code: "WEBSITE_DISABLED",
        message: "Turn the website on to publish it.",
      });
    }
    const snapshot = await scanWebsiteRoutes(ctx, args.workspaceId, PUBLICATION_CLEARANCE, {
      publication: true,
    });
    const draft = await draftFingerprint(snapshot);
    if (args.expectedDraft !== undefined && args.expectedDraft !== draft) {
      // Not this draft: release nothing, but apply what every scan applies,
      // so a restriction the scan found is never held back by a conflict.
      await commitPublicationSnapshot(ctx, args.workspaceId, generation, snapshot, true, false);
      return { published: false, conflict: true, draft, problems: [] };
    }
    const problems = snapshot.statuses.flatMap((status) =>
      status.status === "problem"
        ? [
            {
              path: status.objectKey,
              message: status.problems[0]?.message ?? "This page cannot be published.",
            },
          ]
        : [],
    );
    const published = await commitPublicationSnapshot(
      ctx,
      args.workspaceId,
      generation,
      snapshot,
      true,
      true,
    );
    if (published) {
      await ctx.runMutation(internal.functions.audit.recordEvent, {
        workspaceId: args.workspaceId,
        actorUserId: args.actorUserId,
        ...(args.actorClientId === undefined ? {} : { actorClientId: args.actorClientId }),
        action: "website.published",
        details: { pages: snapshot.statuses.filter((s) => s.status === "live").length },
      });
      return { published: true, problems: [], draft };
    }
    if (problems.length > 0) return { published: false, problems, draft };
  }
  return { published: false, problems: [] };
}

/* ------------------------------- the agent's view ------------------------------- */

export interface SiteFacts {
  enabled: boolean;
  handle: string;
  siteName: string;
  /** Whether the plan draws the site's own layouts and stylesheets. */
  designs: boolean;
  publishedRevision: number | null;
  publishedAt: number | null;
  addresses: string[];
  /** What visitors are served now: path → etag, for the live published rows. */
  published: Array<{ objectKey: string; sourceEtag: string; routePath: string | null; releaseId?: string; releasePageId?: string }>;
}

/** The database half of a status: the site's state, its addresses and its release. */
export async function siteFactsHandler(
  ctx: QueryCtx,
  args: { workspaceId: Id<"workspaces"> },
): Promise<SiteFacts | null> {
  const workspace = await ctx.db.get(args.workspaceId);
  if (workspace === null) return null;
  const state = await ctx.db
    .query("websiteStates")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .unique();
  const rows = await ctx.db
    .query("websiteRouteIndex")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .collect();
  const domains = await ctx.db
    .query("customDomains")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .collect();
  const enabled = state?.state === "enabled";
  return {
    enabled,
    handle: workspace.slug,
    siteName: workspace.displayName,
    designs: await siteDesignsAllowed(ctx, args.workspaceId),
    publishedRevision: state?.siteRevision ?? null,
    publishedAt: state?.publishedAt ?? null,
    addresses: enabled
      ? siteAddresses(
          workspace.slug,
          domains.filter((row) => row.status === "active" && row.wwwOf === undefined).map((row) => row.hostname),
        )
      : [],
    published: rows
      .filter((row) => row.status === "live")
      .map((row) => ({
        objectKey: row.objectKey,
        sourceEtag: row.sourceEtag,
        routePath: row.routePath,
        ...(row.releaseId === undefined ? {} : { releaseId: row.releaseId }),
        ...(row.releasePageId === undefined ? {} : { releasePageId: row.releasePageId }),
      })),
  };
}

/**
 * Where visitors find the site: the app's `/@handle` first, then every custom
 * domain that is live. `<handle>.ctxlc.site` serves the same pages and is never
 * named here, because whatever is named here is what people are sent
 * (docs/decisions/websites/sites-domain.md). Built from the deployment's own origin, never guessed: one without
 * `APP_ORIGIN` lists only what it can name.
 */
export function siteAddresses(handle: string, customHostnames: string[]): string[] {
  const addresses: string[] = [];
  const origin = process.env[APP_ORIGIN_ENV_VAR];
  let base: URL | null = null;
  try {
    base = typeof origin === "string" && origin !== "" ? new URL(origin) : null;
  } catch {
    base = null;
  }
  if (base !== null && base.protocol === "https:") {
    addresses.push(`${base.origin}/@${handle}`);
  }
  for (const hostname of customHostnames) {
    if (!hostname.endsWith(`.${SITES_DOMAIN}`)) addresses.push(`https://${hostname}`);
  }
  return addresses;
}

/** The deployment's own https origin, or `null` when it has none to name. */
function appOrigin(): string | null {
  const origin = process.env[APP_ORIGIN_ENV_VAR];
  try {
    const base = typeof origin === "string" && origin !== "" ? new URL(origin) : null;
    return base !== null && base.protocol === "https:" ? base.origin : null;
  } catch {
    return null;
  }
}

/**
 * Where a person goes in the app for their site: the Website settings (turn
 * it on, connect a domain) and each page, to write it themselves. The same
 * addresses the console builds (`features/console/nav.ts` `settingsHref`,
 * `noteLink.ts` `noteLinkPath`), from the deployment's own origin. Deep links,
 * not shares: each opens only for somebody whose membership already does.
 */
export function siteAppLinks(handle: string): { settings: string | null; page: (path: string) => string | null } {
  const origin = appOrigin();
  const context = `@${encodeURIComponent(handle)}`;
  return {
    settings: origin === null ? null : `${origin}/console/${context}?settings=website`,
    page: (path) =>
      origin === null ? null : `${origin}/note/${context}/${path.split("/").map(encodeURIComponent).join("/")}`,
  };
}

export interface SiteStatus {
  enabled: boolean;
  handle: string;
  /** Website settings in the app, where the owner turns the site on. */
  settingsUrl: string | null;
  draft: string | null;
  publishedRevision: number | null;
  publishedAt: number | null;
  addresses: string[];
  pages: Array<{
    path: string;
    address: string | null;
    /** The page in the app, for the person to open and write. */
    editUrl: string | null;
    status: string;
    audience: string;
    role: string | null;
    changed: boolean;
    problems: string[];
    /** The page's title and menu place, for an agent's map of the site. */
    title?: string | null;
    nav?: number | null;
    /** The named layout a page draws in (`layout: cards`), or null for the frame alone. */
    layout?: string | null;
    /** HTML in the page's note that visitors read as words (`rawHtmlShown`). */
    shownAsText?: string[];
  }>;
  /** Pages visitors are served now that Publish would take down. */
  removed: Array<{ path: string; address: string | null }>;
}

/** What Publish would release now, against what visitors are served. */
export async function siteStatusFor(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
): Promise<SiteStatus | null> {
  const facts = await ctx.runQuery(internal.functions.websites.siteFacts, { workspaceId });
  if (facts === null) return null;
  const links = siteAppLinks(facts.handle);
  const base = {
    enabled: facts.enabled,
    handle: facts.handle,
    settingsUrl: links.settings,
    publishedRevision: facts.publishedRevision,
    publishedAt: facts.publishedAt,
    addresses: facts.addresses,
  };
  if (!facts.enabled) return { ...base, draft: null, pages: [], removed: [] };

  const snapshot = await scanWebsiteRoutes(ctx, workspaceId, PUBLICATION_CLEARANCE, {
    publication: true,
  });
  const shown = new Map(
    snapshot.pages.map((page) => [page.objectKey, rawHtmlShown(parseWebsitePage(page.markdown).body)]),
  );
  const live = new Map(facts.published.map((row) => [row.objectKey, row]));
  const etags = new Map(snapshot.indexed.map((route) => [route.objectKey, route.sourceEtag]));
  // Which layout each page names, so an agent knows which file draws it.
  const layouts = new Map(
    snapshot.pages.map((page) => [page.objectKey, parseWebsitePage(page.markdown).layout ?? null]),
  );
  return {
    ...base,
    draft: await draftFingerprint(snapshot),
    pages: snapshot.statuses.map((status) => ({
      path: status.objectKey,
      address: status.routePath,
      editUrl: links.page(status.objectKey),
      status: status.status,
      audience: status.audience,
      role: status.code ?? null,
      changed: status.status === "live" && live.get(status.objectKey)?.sourceEtag !== etags.get(status.objectKey),
      problems: status.problems.map((problem) => problem.message),
      title: status.title,
      nav: status.nav,
      layout: status.code === undefined ? layouts.get(status.objectKey) ?? null : null,
      ...(status.code === undefined && status.status === "live" && (shown.get(status.objectKey) ?? []).length > 0
        ? { shownAsText: shown.get(status.objectKey) }
        : {}),
    })),
    removed: facts.published
      .filter((row) => !snapshot.statuses.some((status) => status.objectKey === row.objectKey && status.status === "live"))
      .map((row) => ({ path: row.objectKey, address: row.routePath })),
  };
}

/* ------------------------------- the gateway's door ------------------------------- */

export type GatewaySiteAnswer =
  | null
  | (SiteStatus & { action: "status"; visits: SiteVisits | null })
  | (SiteCheck & { action: "check" })
  | (SiteHistory & { action: "history" })
  | (AgentDomain & { action: "domain"; settingsUrl: string | null })
  | SiteOnAnswer
  | { action: "screenshot"; url: string | null; address: string | null; revision: number | null; message?: string; html?: string; draft?: string; changed?: string[]; shownAsText?: string[] }
  | {
      action: "publish";
      published: boolean;
      conflict?: true;
      draft: string | null;
      revision: number | null;
      addresses: string[];
      problems: Array<{ path: string; message: string }>;
      message?: string;
    };

/**
 * `/gateway/site`, after the gateway secret: the user's token is spent here
 * for an owner or editor clearance, and every refusal before it is one `null`
 * — a member cannot tell "not an editor" from "no such workspace".
 */
export async function gatewaySiteHandler(
  ctx: ActionCtx,
  args: {
    hashedAccessToken: string;
    expectedWorkspaceId: string;
    action: string;
    draft?: string;
    path?: string;
    revision?: number;
    hostname?: string;
    /** With screenshot: the saved page, before it is published. */
    unpublished?: boolean;
  },
): Promise<GatewaySiteAnswer> {
  if (!["status", "publish", "check", "screenshot", "history", "domain", "on"].includes(args.action)) return null;
  const cleared = await ctx.runQuery(internal.functions.controlPlane.editorClearanceForGateway, {
    hashedAccessToken: args.hashedAccessToken,
    expectedWorkspaceId: args.expectedWorkspaceId,
  });
  if (cleared === null) return null;
  // From a group chat a site is the asker's to publish, at their own role: never a guest's or a routine's on the sponsor's.
  if (cleared.chatNotAsked === true) return null;

  // Forms cut B2: an owner's or editor's agent turns the site on for one form (`agentSiteOn.ts`).
  if (args.action === "on") return await turnSiteOnForForm(ctx, cleared, args.path);
  if (args.action === "domain") {
    const domain = await ctx.runMutation(internal.functions.customDomains.forAgent, {
      workspaceId: cleared.workspaceId,
      userId: cleared.actorUserId,
      ...(args.hostname === undefined ? {} : { hostname: args.hostname }),
    });
    const facts = await ctx.runQuery(internal.functions.websites.siteFacts, { workspaceId: cleared.workspaceId });
    return { action: "domain", ...domain, settingsUrl: facts === null ? null : siteAppLinks(facts.handle).settings };
  }
  if (args.action === "status") {
    // Asked after the clearance, and for this workspace alone.
    const [status, visits] = await Promise.all([siteStatusFor(ctx, cleared.workspaceId), siteVisits(visitsEnv(), cleared.workspaceId)]);
    return status === null ? null : { action: "status", ...status, visits: status.enabled ? visits : null };
  }
  if (args.action === "screenshot") {
    const target = args.unpublished === true
      ? await siteDraftPictureFor(ctx, cleared.workspaceId, args.path ?? "/", draftFingerprint)
      : await ctx.runMutation(internal.functions.websites.siteShotTarget, {
          workspaceId: cleared.workspaceId,
          page: args.path ?? "/",
        });
    return "message" in target
      ? { action: "screenshot", url: null, address: null, revision: null, message: target.message }
      : { action: "screenshot", ...target };
  }
  if (args.action === "history") {
    const history = await siteHistoryFor(ctx, cleared.workspaceId, {
      ...(args.revision === undefined ? {} : { revision: args.revision }),
      ...(args.path === undefined ? {} : { path: args.path }),
    });
    return { action: "history", ...history };
  }
  if (args.action === "check") {
    const check = await siteCheckFor(ctx, cleared.workspaceId, draftFingerprint, args.path);
    return check === null ? null : { action: "check", ...check };
  }

  let outcome: PublishOutcome;
  try {
    outcome = await publishWebsiteAs(ctx, {
      workspaceId: cleared.workspaceId,
      actorUserId: cleared.actorUserId,
      actorClientId: cleared.clientId,
      ...(args.draft === undefined ? {} : { expectedDraft: args.draft }),
    });
  } catch (error) {
    if (error instanceof ConvexError && (error.data as { code?: string })?.code === "WEBSITE_DISABLED") {
      return {
        action: "publish",
        published: false,
        draft: null,
        revision: null,
        addresses: [],
        problems: [],
        message: "Turn the website on to publish it. Only the workspace's owner can, in the app.",
      };
    }
    throw error;
  }
  const facts = await ctx.runQuery(internal.functions.websites.siteFacts, { workspaceId: cleared.workspaceId });
  return {
    action: "publish",
    published: outcome.published,
    ...(outcome.conflict ? { conflict: true as const } : {}),
    draft: outcome.draft ?? null,
    revision: facts?.publishedRevision ?? null,
    addresses: facts?.addresses ?? [],
    problems: outcome.problems,
  };
}

/* --------------------------------- validators --------------------------------- */

const nullableNumber = v.union(v.number(), v.null());
const nullableString = v.union(v.string(), v.null());

export const siteFactsValidator = v.union(
  v.null(),
  v.object({
    enabled: v.boolean(),
    handle: v.string(),
    siteName: v.string(),
    designs: v.boolean(),
    publishedRevision: nullableNumber,
    publishedAt: nullableNumber,
    addresses: v.array(v.string()),
    published: v.array(v.object({ objectKey: v.string(), sourceEtag: v.string(), routePath: nullableString, releaseId: v.optional(v.string()), releasePageId: v.optional(v.string()) })),
  }),
);

const pathAndWhy = v.object({ path: v.string(), why: v.string() });

const siteCheckAnswerValidator = v.object({
  action: v.literal("check"),
  enabled: v.boolean(),
  draft: nullableString,
  routes: v.array(v.object({ address: v.string(), path: v.string(), status: v.string(), audience: v.string() })),
  pageProblems: v.array(v.object({ path: v.string(), problems: v.array(v.string()) })),
  links: v.array(v.object({ path: v.string(), line: v.number(), target: v.string(), problem: v.string() })),
  pictures: v.array(
    v.object({ name: v.string(), bytes: nullableNumber, usedBy: v.array(v.string()), labels: v.array(v.string()), problem: nullableString }),
  ),
  code: v.array(
    v.object({
      path: v.string(),
      role: v.string(),
      removed: v.array(v.object({ line: nullableNumber, what: v.string(), why: v.string() })),
    }),
  ),
  warnings: v.array(pathAndWhy),
  more: v.object({ links: v.number(), removed: v.number() }),
  inspected: v.union(v.null(), v.object({ path: v.string(), output: v.string(), truncated: v.boolean() })),
});

const siteHistoryAnswerValidator = v.object({
  action: v.literal("history"),
  versions: v.array(v.object({ revision: v.number(), publishedAt: v.number(), pages: v.number(), live: v.boolean() })),
  version: v.union(
    v.null(),
    v.object({
      revision: v.number(),
      publishedAt: v.number(),
      files: v.array(v.object({ path: v.string(), text: v.string() })),
      more: v.array(v.string()),
      withheld: v.number(),
      addedSince: v.array(v.string()),
    }),
  ),
  message: v.optional(v.string()),
});

export const gatewaySiteValidator = v.union(
  v.null(),
  v.object({
    action: v.literal("domain"),
    ...agentDomainValidator.fields,
    settingsUrl: nullableString,
  }),
  siteCheckAnswerValidator,
  siteHistoryAnswerValidator,
  v.object({
    action: v.literal("on"),
    turnedOn: v.boolean(),
    already: v.optional(v.literal(true)),
    addresses: v.array(v.string()),
    settingsUrl: nullableString,
    message: v.optional(v.string()),
  }),
  v.object({
    action: v.literal("screenshot"),
    url: nullableString,
    address: nullableString,
    revision: nullableNumber,
    message: v.optional(v.string()),
    html: v.optional(v.string()),
    draft: v.optional(v.string()),
    changed: v.optional(v.array(v.string())),
    shownAsText: v.optional(v.array(v.string())),
  }),
  v.object({
    action: v.literal("status"),
    enabled: v.boolean(),
    handle: v.string(),
    settingsUrl: nullableString,
    draft: nullableString,
    publishedRevision: nullableNumber,
    publishedAt: nullableNumber,
    addresses: v.array(v.string()),
    pages: v.array(
      v.object({
        path: v.string(),
        address: nullableString,
        editUrl: nullableString,
        status: v.string(),
        audience: v.string(),
        role: nullableString,
        changed: v.boolean(),
        problems: v.array(v.string()),
        title: v.optional(nullableString),
        nav: v.optional(nullableNumber),
        layout: v.optional(nullableString),
        shownAsText: v.optional(v.array(v.string())),
      }),
    ),
    removed: v.array(v.object({ path: v.string(), address: nullableString })),
    /** `null` when nobody can say, which is not the same as nobody came. */
    visits: v.union(
      v.null(),
      v.object({ week: v.number(), month: v.number(), pages: v.array(v.object({ address: v.string(), week: v.number(), month: v.number() })) }),
    ),
  }),
  v.object({
    action: v.literal("publish"),
    published: v.boolean(),
    conflict: v.optional(v.literal(true)),
    draft: nullableString,
    revision: nullableNumber,
    addresses: v.array(v.string()),
    problems: v.array(v.object({ path: v.string(), message: v.string() })),
    message: v.optional(v.string()),
  }),
);

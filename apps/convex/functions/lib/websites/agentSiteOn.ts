/**
 * An agent turning a workspace's website on, for one form (forms cut B2).
 *
 * _Decided by Sayo, 2026-12-04, 9:55 AM ET_ ("Yes to both B1 and B2 with
 * Steve's conditions"; `projects/forms-and-tables/b-security-review.md`): when
 * a workspace has no site, an owner's or editor's agent may turn it on so a
 * form it built is live at `<workspace>.ctxlc.site`, with no trip to Settings.
 * Until then only the owner could, in the app (`state.ts`).
 *
 * What keeps that narrow, each checked here in code:
 *
 *  - **Owner or editor.** The grant is cleared as an editor's
 *    (`editorClearanceForGateway`), the file access is asked again at
 *    `editor`, and the lifecycle row is written at `editor`
 *    (`recordWebsiteEnabledHandler` with `form`). A member's agent is `null`.
 *  - **A form-only start.** It turns on only when the website folder holds
 *    nothing but the form's own page: turning a site on publishes what its
 *    folder holds, so anything else there would go live beside the form, and
 *    that one stays the owner's call in the app. No starter homepage is
 *    written either.
 *  - **Off by default.** The gateway offers the action only behind
 *    `CONTEXT_FORMS_SITE_SWITCH = "on"`, and the call is judged on the
 *    person's own words like every widening (`apps/mcp/src/privacy/widening.js`).
 *
 * The gateway has already read the page and found a form block on it; this
 * file decides only who may and whether the folder holds anything else.
 */

import { ConvexError } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../../../_generated/server";
import { siteAppLinks } from "./agentSite";
import { ensureWebsitePublicationRule } from "./publication";
import { realSitePath, siteRoot } from "./siteRoot";
import { nodePaths } from "../nodes/paths";

/** A form's page, as the site names it: one Markdown note under `website/`. */
const FORM_PAGE = /^website\/[^\0]{1,300}\.md$/;

export interface SiteOnAnswer {
  action: "on";
  /** True only when this call turned the site on. */
  turnedOn: boolean;
  /** The site was already on: nothing changed. */
  already?: true;
  addresses: string[];
  settingsUrl: string | null;
  message?: string;
}

/**
 * What the website folder holds beside `form`, at the folder doing the
 * website's job now: whether the form's page is there, and how many other
 * live files are (counting stops at the first).
 */
export async function formSiteStartHandler(
  ctx: QueryCtx,
  args: { workspaceId: Id<"workspaces">; form: string },
): Promise<{ formFound: boolean; others: number }> {
  const root = await siteRoot(ctx.db, args.workspaceId);
  const formAt = realSitePath(root, args.form);
  const paths = await nodePaths(ctx.db, args.workspaceId);
  const page = await paths.liveAt(formAt);
  const formFound = page !== null && page.kind !== "folder";
  let others = 0;
  await paths.below(root, (row) => {
    if (row.goneAt !== undefined || row.kind === "folder" || row.path === formAt) return;
    others += 1;
    return false;
  });
  return { formFound, others };
}

function codeOf(error: unknown): string | null {
  if (!(error instanceof ConvexError)) return null;
  const data = error.data as { code?: unknown } | null;
  return typeof data?.code === "string" ? data.code : null;
}

/** Turn the site on for `form`, for an owner or editor already cleared by the gateway route. */
export async function turnSiteOnForForm(
  ctx: ActionCtx,
  cleared: { workspaceId: Id<"workspaces">; actorUserId: Id<"users"> },
  form: string | undefined,
): Promise<SiteOnAnswer | null> {
  const facts = await ctx.runQuery(internal.functions.websites.siteFacts, { workspaceId: cleared.workspaceId });
  if (facts === null) return null;
  const settingsUrl = siteAppLinks(facts.handle).settings;
  const answer = (fields: Omit<SiteOnAnswer, "action" | "settingsUrl">): SiteOnAnswer => ({
    action: "on",
    settingsUrl,
    ...fields,
  });
  if (form === undefined || !FORM_PAGE.test(form) || form.split("/").includes("..")) {
    return answer({ turnedOn: false, addresses: [], message: 'name the form\'s page under website/, e.g. form: "website/sign-up.md"' });
  }
  if (facts.enabled) return answer({ turnedOn: false, already: true, addresses: facts.addresses });

  // Asked again at `editor` on the live membership, not taken from the grant alone.
  let access;
  try {
    access = await ctx.runQuery(internal.functions.files.authorizeFileAccess, {
      actorUserId: cleared.actorUserId,
      workspaceId: cleared.workspaceId,
      minimum: "editor",
    });
  } catch (error) {
    if (codeOf(error) !== null) return null;
    throw error;
  }

  const start = await ctx.runQuery(internal.functions.websites.formSiteStart, {
    workspaceId: cleared.workspaceId,
    form,
  });
  if (!start.formFound) {
    return answer({ turnedOn: false, addresses: [], message: `there is no page at ${form}: write the form there first, then turn the site on` });
  }
  if (start.others > 0) {
    return answer({
      turnedOn: false,
      addresses: [],
      message:
        "the website folder already holds other notes, and turning the site on would publish them beside the form. Only the workspace's owner can turn this site on, in the app's Website settings.",
    });
  }

  await ensureWebsitePublicationRule(ctx, {
    workspaceId: cleared.workspaceId,
    actorUserId: cleared.actorUserId,
    actorName: access.actorName,
  });
  await ctx.runMutation(internal.functions.workspaces.recordWebsiteEnabled, {
    workspaceId: cleared.workspaceId,
    actorUserId: cleared.actorUserId,
    form,
  });
  const after = await ctx.runQuery(internal.functions.websites.siteFacts, { workspaceId: cleared.workspaceId });
  return answer({ turnedOn: true, addresses: after?.addresses ?? [] });
}

/**
 * Where a feedback report goes: to a private note in the pinned context, beside the bug reports filed by text
 * (`functions/bugNotes.ts`), and, while both tools run side by side, to Sentry as before. `FEEDBACK_DESTINATION`
 * decides: unset sends to both, `sentry` is the way back to Sentry alone, and `notes` ends the Sentry copy.
 *
 * PostHog is told only that a report arrived (`lib/observability/posthog.ts`): its events cannot hold a picture, and
 * the person's words belong in a note the team can delete. A picture is the one the app already masked and
 * `report.ts` already checked for size and type; it is stored in the workspace's opaque image store under a name made
 * from its bytes, and only a reader of the note that embeds it is shown it.
 *
 * A report about somebody's content (`functions/reports.ts`) never becomes a note: it names who reported whom, the
 * whole team reads these notes, and staff already have it in the Reports tab and by mail. Only its Sentry copy follows
 * the switch.
 *
 * A deployment with no pinned context (a self-hosted one) keeps Sentry whatever the switch says, so a report is never
 * accepted with nowhere to go.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../../../_generated/server";
import { fileBugNote, type BugDestination } from "../../bugNotes";
import { pasteImageLeaf } from "../fileOps";
import { pinnedContextWorkspace } from "../pinnedContext";
import type { BugNoteDetails } from "./bugNote";
import { feedbackTarget, postToSentry, type FeedbackSend } from "./deliver";
import type { SentryTarget } from "./envelope";
import type { FeedbackReport } from "./report";

export type FeedbackRoute = { sentry: SentryTarget } | { send: FeedbackSend };

function intakeStopped(): boolean {
  return process.env.FEEDBACK_INTAKE?.trim().toLowerCase() === "disabled";
}

/** Anything but the two words is the side-by-side run, so a typing mistake never loses a copy. */
function destination(): "both" | "notes" | "sentry" {
  const named = process.env.FEEDBACK_DESTINATION?.trim().toLowerCase();
  return named === "notes" || named === "sentry" ? named : "both";
}

/** Whether this deployment takes reports at all, for a query deciding whether to draw the button. */
export async function takesFeedback(ctx: QueryCtx): Promise<boolean> {
  if (intakeStopped()) return false;
  if (feedbackTarget() !== null) return true;
  return destination() !== "sentry" && (await pinnedContextWorkspace(ctx)) !== null;
}

/** The one place a report from this person goes now, or null when this deployment takes none. */
export async function feedbackRoute(
  ctx: ActionCtx,
  userId: Id<"users">,
): Promise<((report: FeedbackReport) => FeedbackRoute) | null> {
  if (intakeStopped()) return null;
  const sentry = feedbackTarget();
  if (destination() !== "sentry") {
    const where = await ctx.runQuery(internal.functions.bugNotes.destination, { userId });
    if (where !== null) {
      const copy = destination() === "both" ? sentry : null;
      return (report) => report.contentReport !== undefined ? (copy === null ? { send: async () => true } : { sentry: copy }) : ({
        // Sent once either holds it: a retry after one of the two took it would file the report twice.
        send: async (eventId, now) => {
          const [filed, copied] = await Promise.all([
            fileReport(ctx, where, report, eventId, now),
            copy === null ? false : postToSentry(copy, { eventId, userId, now, report }),
          ]);
          return filed || copied;
        },
      });
    }
  }
  return sentry === null ? null : () => ({ sentry });
}

async function fileReport(
  ctx: ActionCtx,
  where: BugDestination,
  report: FeedbackReport,
  eventId: string,
  now: number,
): Promise<boolean> {
  let screenshotLeaf: string | undefined;
  if (report.screenshot !== undefined) {
    try {
      screenshotLeaf = await storeScreenshot(ctx, where.workspaceId, report.screenshot);
    } catch {
      // Not sent: the person's report is kept by the app and tried again, picture included. Never logged with it.
      console.error("feedback_screenshot_failed", { workspaceId: where.workspaceId });
      return false;
    }
  }
  return await fileBugNote(ctx, where, {
    message: report.message,
    ...(report.texts === undefined ? {} : { texts: report.texts }),
    eventId,
    now,
    details: detailsOf(report, screenshotLeaf),
  });
}

async function storeScreenshot(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  screenshot: NonNullable<FeedbackReport["screenshot"]>,
): Promise<string> {
  // A copy with a buffer of its own: the view may sit inside a larger one.
  const bytes = new Uint8Array(screenshot.data).buffer;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 16);
  const leaf = pasteImageLeaf({ hash, contentType: screenshot.contentType });
  await ctx.runAction(internal.functions.files.runFileOperation, {
    workspaceId,
    scope: "private",
    operation: { kind: "writeImage", leaf, bytes, contentType: screenshot.contentType },
  });
  return leaf;
}

function detailsOf(report: FeedbackReport, screenshotLeaf: string | undefined): BugNoteDetails {
  const { system } = report;
  return {
    source: report.source,
    screen: report.screen,
    platform: report.app.platform,
    ...(report.app.build === undefined ? {} : { build: report.app.build }),
    ...(system === undefined ? {} : { system: system.version === undefined ? system.family : `${system.family} ${system.version}` }),
    ...(report.errorEventId === undefined ? {} : { errorEventId: report.errorEventId }),
    ...(report.agentClient === undefined ? {} : { agentClient: report.agentClient }),
    ...(report.activity === undefined ? {} : { activity: report.activity }),
    ...(screenshotLeaf === undefined ? {} : { screenshotLeaf }),
  };
}

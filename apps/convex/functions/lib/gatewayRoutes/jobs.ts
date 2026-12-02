/**
 * `POST /gateway/jobs/*`: minting, opening and reporting on queued gateway
 * work.
 *
 * Split out of `http.ts`, which keeps every route declared and registered
 * under the same name and path, built by the same factory, and passes these
 * handlers to it; this module registers nothing. The factory's secret check
 * still runs before any of this code.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, randomOpaqueToken, stringField } from "../gatewayAuth";

export async function gatewayJobsCreateHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  const job = body.job && typeof body.job === "object" && !Array.isArray(body.job)
    ? body.job as Record<string, unknown>
    : null;
  // The only kind of job the gateway queues is an image upload (`createGatewayJobHandler`), checked again there.
  if (accessToken === null || expected === null || job?.kind !== "image_upload") {
    return json({ ticket: null });
  }
  const image = {
    imageSha256: typeof job.sha256 === "string" ? job.sha256 : undefined,
    imageBytes: typeof job.bytes === "number" ? job.bytes : undefined,
  };

  const ticket = randomOpaqueToken();
  const created = await ctx.runMutation(internal.functions.controlPlane.createGatewayJob, {
    hashedAccessToken: await hashToken(accessToken),
    expectedWorkspaceId: expected,
    hashedTicket: await hashToken(ticket),
    kind: "image_upload",
    ...image,
  });
  return json({ ticket: created ? ticket : null });
}

export async function gatewayJobsOpenHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const ticket = stringField(body, "ticket");
  if (ticket === null) return json({ job: null });
  const contentSha256 = stringField(body, "contentSha256");
  const opened = await ctx.runAction(internal.functions.controlPlane.openGatewayJob, {
    hashedTicket: await hashToken(ticket),
    ...(contentSha256 === null ? {} : { contentSha256 }),
  });
  return json({ job: opened });
}

export async function gatewayJobsReportHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const ticket = stringField(body, "ticket");
  const result = body.result && typeof body.result === "object" && !Array.isArray(body.result)
    ? body.result as Record<string, unknown>
    : null;
  const status =
    result?.status === "queued" || result?.status === "complete" || result?.status === "failed"
      ? result.status
      : null;
  const rawProgress =
    result?.progress && typeof result.progress === "object" && !Array.isArray(result.progress)
      ? result.progress as Record<string, unknown>
      : null;
  const progress =
    rawProgress !== null &&
    (rawProgress.phase === "copying" || rawProgress.phase === "deleting" || rawProgress.phase === "rewriting") &&
    typeof rawProgress.completed === "number" &&
    Number.isInteger(rawProgress.completed) &&
    rawProgress.completed >= 0 &&
    typeof rawProgress.total === "number" &&
    Number.isInteger(rawProgress.total) &&
    rawProgress.total > 0 &&
    rawProgress.completed <= rawProgress.total
      ? {
          phase: rawProgress.phase as "copying" | "deleting" | "rewriting",
          completed: rawProgress.completed,
          total: rawProgress.total,
        }
      : null;
  if (ticket !== null && status !== null) {
    try {
      await ctx.runMutation(internal.functions.controlPlane.reportGatewayJob, {
        hashedTicket: await hashToken(ticket),
        result: {
          status,
          ...(typeof result?.error === "string" ? { error: result.error } : {}),
          ...(progress === null ? {} : { progress }),
        },
      });
    } catch {
      // A transport/database failure must reach the Queue consumer so it can
      // retry after the live lease. The response carries no ticket state.
      return json({ ok: false }, 503);
    }
  }
  return json({ ok: true });
}

/**
 * `POST /gateway/mover/open`: the mover spends one page's ticket and gets that
 * page's two buckets back (`managedProvisioning.openMoverPage`). The ticket is
 * the only field read; a spent, expired or overtaken one answers `null`.
 */
export async function gatewayMoverOpenHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const ticket = stringField(body, "ticket");
  if (ticket === null) return json({ page: null });
  try {
    const page: unknown = await ctx.runAction(internal.functions.managedProvisioning.openMoverPage, {
      hashedTicket: await hashToken(ticket),
    });
    return json({ page: page ?? null });
  } catch {
    // The mover answers SOURCE_UNAVAILABLE and the page is retried.
    return json({ ok: false }, 503);
  }
}

/**
 * `POST /gateway/scan/open`: the splice scan's door spends one page's ticket (`scanTickets`) and gets that one
 * workspace's storage back (`splicedScan.openScan`). The ticket is the only field read; a spent, expired or foreign
 * one answers `null`.
 */
export async function gatewayScanOpenHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const ticket = stringField(body, "ticket");
  if (ticket === null) return json({ opened: null });
  try {
    const opened: unknown = await ctx.runAction(internal.functions.splicedScan.openScan, {
      hashedTicket: await hashToken(ticket),
    });
    return json({ opened: opened ?? null });
  } catch {
    // The door answers UNAVAILABLE and the workspace counts as failed.
    return json({ ok: false }, 503);
  }
}

/**
 * `POST /gateway/tex-store/open`: the gateway checks a Tex store ticket
 * (`texStoreTickets`) before it passes the control plane's call to a Durable
 * Object. Answers the workspace and the owners it may reach, or `null`.
 */
export async function gatewayTexStoreOpenHandler(
  ctx: ActionCtx,
  body: Record<string, unknown>,
): Promise<Response> {
  const ticket = stringField(body, "ticket");
  if (ticket === null) return json({ opened: null });
  const opened = await ctx.runQuery(internal.functions.texStoreTickets.open, {
    hashedTicket: await hashToken(ticket),
    now: Date.now(),
  });
  return json({ opened });
}

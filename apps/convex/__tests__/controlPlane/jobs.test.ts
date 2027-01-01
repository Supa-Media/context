import { describe, expect, test } from "vitest";
import type { ActionCtx } from "../../_generated/server";
import { gatewayJobsReportHandler } from "../../functions/lib/gatewayRoutes/jobs";

/* -------------------------------------------------------------------------- */
/* 3c. /gateway/jobs/* — queued gateway work                                  */
/* -------------------------------------------------------------------------- */

describe("/gateway/jobs/*", () => {
  test("a failed report returns a generic retryable error to the gateway", async () => {
    const ctx = {
      runMutation: async () => { throw new Error("database unavailable"); },
    } as unknown as ActionCtx;
    const response = await gatewayJobsReportHandler(ctx, {
      ticket: "opaque-ticket",
      result: { status: "queued" },
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false });
  });

});

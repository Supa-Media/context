/**
 * `POST /gateway/render-pass` — a one-time pass for the page-picture browser to open the app as the person whose
 * connection asked (`functions/renderPasses.ts`). Registered by the gateway factory in `http.ts`, so the gateway
 * secret is checked before this runs; the user's own token is then spent for the clearance. Every refusal is
 * `{ render: null }`.
 */

import type { ActionCtx } from "../../../_generated/server";
import { mintRenderPass } from "../../renderPasses";
import { json, stringField } from "../gatewayAuth";

export async function gatewayRenderPassHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expectedWorkspaceId = stringField(body, "expectedWorkspaceId");
  if (accessToken === null || expectedWorkspaceId === null) return json({ render: null });
  return json({ render: await mintRenderPass(ctx, { accessToken, expectedWorkspaceId }) });
}

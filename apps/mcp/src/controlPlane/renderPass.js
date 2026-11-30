/**
 * A one-time pass for the page-picture browser to open the app as this connection's person
 * (`apps/convex/functions/renderPasses.ts`), for `fetch` with `args: { render: true }` (`../tools/renderPage.js`).
 */
import { CONTROL_PLANE_SITE_TIMEOUT_MS, ControlPlaneError } from "./client.js";

export function createRenderPassMethods({ post, required }) {
  return {
    /**
     * `{ pass, slug }` for this token's person and the workspace named, or `null` for every refusal: not one of the
     * person's own AI connections, no private notes, not covered, out of passes for the hour.
     */
    async renderPass(accessToken, expectedWorkspaceId) {
      const parsed = await post("/gateway/render-pass", { accessToken, expectedWorkspaceId }, { timeoutMs: CONTROL_PLANE_SITE_TIMEOUT_MS });
      const render = required(parsed, "render");
      if (render === null) return null;
      if (!render || typeof render.pass !== "string" || typeof render.slug !== "string") throw new ControlPlaneError("malformed render pass");
      return { pass: render.pass, slug: render.slug };
    },
  };
}

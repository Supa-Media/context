/**
 * The picture of an app page for `fetch` with `args: { render: true }` (`../tools/renderPage.js`): a one-time pass from
 * the control plane for this connection's person (`apps/convex/functions/renderPasses.ts`), handed with the page to
 * the page-picture browser (`infra/site-shots` `/app-shot`). The pass goes from one to the other here and nowhere
 * else: never to the tool, its answer or a log.
 */
import { appOriginOf } from "../notes/appLink.js";

/**
 * `renderApp({ path: (slug) => appPath, width?, height? })` →
 * `{ png, width, height, settled, slug }`, or `{ error }` with one plain sentence.
 */
export function renderAppFor({ session, controlPlane, env }) {
  return async ({ path, width, height }) => {
    const origin = appOriginOf(env);
    const binding = env?.SITE_SHOTS;
    if (origin === null || typeof binding?.fetch !== "function") return { error: "pictures of the app are not set up on this deployment" };
    let minted;
    try {
      minted = await controlPlane.renderPass(session.accessToken, session.workspaceId);
    } catch {
      return { error: "the app could not be opened just now; try again in a minute" };
    }
    if (minted === null) {
      return {
        error:
          "this connection cannot have the app opened as its person: only one of the person's own AI connections that sees their private notes can, up to 60 pictures an hour",
      };
    }
    const response = await binding.fetch("https://site-shots/app-shot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ origin, pass: minted.pass, to: path(minted.slug), ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }) }),
    }).catch(() => null);
    const body = response === null ? null : await response.json().catch(() => null);
    if (!response?.ok || typeof body?.png !== "string") {
      return { error: typeof body?.error === "string" ? body.error : "the browser could not take the picture" };
    }
    return { png: body.png, width: body.width, height: body.height, settled: body.settled === true, slug: minted.slug };
  };
}

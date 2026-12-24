/**
 * A pull request's own copy of the scripts-off HTML block's page
 * (`infra/embed-sandbox/src/still.js`), so a change to it can be tried before
 * it merges: a preview deploys no sandbox Worker of its own.
 *
 * Answered only on the preview router's `workers.dev` host, never on the
 * `pr<N>.preview.context.lc` address people open the app at, so on a preview
 * the frame is on a separate address as in production. No other router host
 * matches, production's and staging's included, and this answers `null` there.
 */

import { STILL_PATH, stillResponse } from "../../embed-sandbox/src/still.js";

const PREVIEW_HOST = /^context-router-pr([1-9]\d{0,6})\.[a-z0-9-]+\.workers\.dev$/;

export function previewStillResponse(request: Request, url: URL): Promise<Response> | null {
  if (url.pathname !== STILL_PATH) return null;
  const pr = PREVIEW_HOST.exec(url.hostname)?.[1];
  if (pr === undefined) return null;
  // This pull request's app, at either of its two addresses, and no other's.
  return stillResponse(request, [`https://pr${pr}.preview.context.lc`, `https://${url.hostname}`]);
}

/**
 * A pull request's own copy of the scripts-off HTML block's page
 * (`infra/embed-sandbox/src/still.js`), so a change to it can be tried before
 * it merges: a preview deploys no sandbox Worker of its own.
 *
 * It is answered by the preview's emulators Worker, for its address: the app
 * is served by the router, on another host, so the frame is on a separate
 * address as in production. That Worker holds made-up data only and is never
 * deployed to staging or production, so no live Worker carries this.
 */
import { STILL_PATH, stillResponse } from "../../../infra/embed-sandbox/src/still.js";

const PREVIEW_HOST = /^context-emulators-pr([1-9]\d{0,6})\.([a-z0-9-]+)\.workers\.dev$/;

/** The page, or `null` for any other path or host. */
export function previewStillResponse(request) {
  const url = new URL(request.url);
  if (url.pathname !== STILL_PATH) return null;
  const match = PREVIEW_HOST.exec(url.hostname);
  if (match === null) return null;
  const [, pr, account] = match;
  // This pull request's app, at either of its two addresses, and no other's.
  return stillResponse(request, [`https://pr${pr}.preview.context.lc`, `https://context-router-pr${pr}.${account}.workers.dev`]);
}

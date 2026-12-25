import { CloudflareApiError } from "../cloudflare/errors";
import { isIsolatedPreview } from "../previewDeployment";

/** One error as `describeErrors` writes it: Cloudflare's number, then its message. */
const CODED = /^\d{3,6}\b/;

/**
 * Cloudflare's status, error code and message for a refused storage step, recorded after our own code on a preview
 * only (`CLOUDFLARE_REFUSED: HTTP 403: …`): it holds fictional data, and its setup log has to say why. Anywhere else
 * it is undefined and only our code is recorded: Cloudflare's text can name an account. An answer with no coded error keeps only its status, since the rest would be a raw body.
 * `packages/sandbox/src/seed.mjs` (`publicRefusal`) takes names, ids and values out before it prints this.
 */
export function refusalDetail(error: unknown): string | undefined {
  if (!isIsolatedPreview() || !(error instanceof CloudflareApiError)) return undefined;
  const status = error.status === undefined ? "no answer" : `HTTP ${error.status}`;
  // Plain ASCII, because `backupPending.ts` counts failures under this text and Convex refuses any other record key.
  // Curly quotes become straight ones, so `publicRefusal` still sees that what is inside them was quoted.
  const said = error.detail.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\x20-\x7e]+/g, " ");
  return CODED.test(error.detail) ? `${status}: ${said}`.slice(0, 500) : status;
}

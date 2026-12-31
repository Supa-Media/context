/**
 * How an app's screens reach the gateway for `readApp` (`@context/sdk/operations`): a POST to the open workspace's own
 * address with the console's grant, the workspace named beside the read (`apps/mcp/src/http/appActionRoute.js`).
 */
import { postWithGrant } from "../../../../offline/folderTransport";

/** The panel shows its own words meanwhile, so a slow answer is still worth having. */
const TIMEOUT_MS = 30_000;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** The read's own JSON, or null where it was refused or never answered. */
export type AppReadSend = (path: string, body: object) => Promise<unknown>;

/** The gateway that serves `mcpEndpoint`, at `slug`'s own address, or null with no such address. */
export function appReadOrigin(mcpEndpoint: string, slug: string | null | undefined): string | null {
  if (typeof slug !== "string" || !SLUG.test(slug)) return null;
  let parsed: URL;
  try {
    parsed = new URL(mcpEndpoint);
  } catch {
    return null;
  }
  return parsed.protocol === "https:" || parsed.protocol === "http:" ? `${parsed.origin}/@${slug}` : null;
}

export function appReadSend(options: {
  origin: string;
  workspaceId: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  fetchImpl?: typeof fetch;
}): AppReadSend {
  const { origin, workspaceId, token, fetchImpl } = options;
  return async (path, body) => {
    const answer = await postWithGrant({ timeoutMs: TIMEOUT_MS, url: `${origin}${path}`, token, body: JSON.stringify({ workspaceId, ...body }), ...(fetchImpl ? { fetchImpl } : {}) });
    return answer?.status === 200 ? answer.body : null;
  };
}

/**
 * The names a project's open lifecycle steps wait on that reach no inbox (SUPA-201), asked of the gateway's
 * `POST /@slug/files/lifecycle-unknown` with the console's own grant, as the area routines are
 * (`../areas/useAreaRoutineState.ts`): the session's own workspace and one sheet, named in the body. The gateway reads
 * the workspace object's list at the session's clearance (`apps/mcp/src/http/lifecycleUnknownRoute.js`).
 */

import { postDataSync } from "../../data/dataSync";
import type { NoInbox } from "@context/sdk/folder";

export const LIFECYCLE_UNKNOWN_PATH = "/files/lifecycle-unknown";
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** `POST /@slug/files/lifecycle-unknown` on the gateway that serves `mcpEndpoint`, or null. */
export function lifecycleUnknownUrl(mcpEndpoint: string, slug: string | null | undefined): string | null {
  if (typeof slug !== "string" || !SLUG.test(slug)) return null;
  let parsed: URL;
  try {
    parsed = new URL(mcpEndpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return `${parsed.origin}/@${slug}${LIFECYCLE_UNKNOWN_PATH}`;
}

/** The answer's rows for `path`, each a step id and a name; null for no answer or one not served. */
export function readNoInbox(body: unknown, path: string): NoInbox[] | null {
  if (body === null || typeof body !== "object") return null;
  const answer = body as { served?: unknown; unknown?: unknown };
  if (answer.served !== true || !Array.isArray(answer.unknown)) return null;
  const rows: NoInbox[] = [];
  for (const row of answer.unknown as unknown[]) {
    if (row === null || typeof row !== "object") continue;
    const { path: at, step, name } = row as { path?: unknown; step?: unknown; name?: unknown };
    if (at !== path || typeof step !== "string" || typeof name !== "string" || step === "" || name.trim() === "") continue;
    rows.push({ step, name: name.trim() });
  }
  return rows;
}

type Token = (refresh: false | { rejected: string }) => Promise<string>;

/** One ask for one sheet: its names with no inbox, or null when it can't be had. */
export async function askNoInbox(options: { url: string; workspaceId: string; path: string; token: Token; fetchImpl?: typeof fetch }): Promise<NoInbox[] | null> {
  const answer = await postDataSync({ url: options.url, token: options.token, payload: { workspaceId: options.workspaceId, path: options.path }, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
  if (answer === null || answer.status !== 200) return null;
  return readNoInbox(answer.body, options.path);
}

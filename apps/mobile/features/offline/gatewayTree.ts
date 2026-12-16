/**
 * A page of a workspace's whole tree through the gateway's `POST /files/tree`
 * (`apps/mcp/src/live/treeManifestRoute.js`): judged and drawn in the
 * workspace's object, one hop from a browser tab, instead of the control
 * plane's `syncManifest`, which read the same object a thousand rows a call
 * (@supa, 2026-12-16).
 *
 * `null` means "ask the control plane": the gateway's own word that this is not
 * its to answer (409 `not_object`: a workspace whose notes are not in its object
 * yet, one behind on a change), no grant, a refusal, a network failure, or a
 * body this build cannot read. A tab's tree is never left without an answer
 * because of this road.
 *
 * Fields are read by name, never spread, and a page with anything malformed is
 * refused whole rather than drawn in part.
 */

import { postWithGrant } from "./gatewayFolderNotes";
import type { ManifestEntry, ManifestFolder, ManifestPage } from "./mirrorSync";
import type { Visibility } from "../console/files/types";

/** One page of ten thousand names is a large body: longer than a folder page, and the control plane still behind it. */
export const GATEWAY_TREE_TIMEOUT_MS = 15_000;

/** `POST /files/tree` on the gateway that serves `mcpEndpoint`, or `null`. The grant names the workspace. */
export function treeUrl(mcpEndpoint: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(mcpEndpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return `${parsed.origin}/files/tree`;
}

const isVisibility = (value: unknown): value is Visibility => typeof value === "string" && value !== "";
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The gateway's answer as a manifest page, or `null` for a body this build cannot read. */
export function treeAnswer(body: unknown): ManifestPage | null {
  if (!body || typeof body !== "object") return null;
  const { entries, folders, cursor, truncated, manifestUsable } = body as Record<string, unknown>;
  if (!Array.isArray(entries) || !Array.isArray(folders)) return null;
  if (cursor !== null && typeof cursor !== "string") return null;
  if (truncated !== false || manifestUsable !== true) return null;
  const pageEntries: ManifestEntry[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") return null;
    const { path, etag, size, updatedAt, visibility, inherited, exception, readOnly } = entry as Record<string, unknown>;
    if (typeof path !== "string" || !isVisibility(visibility) || !isVisibility(inherited)) return null;
    if (typeof exception !== "boolean" || typeof readOnly !== "boolean") return null;
    pageEntries.push({
      path,
      ...(typeof etag === "string" && etag !== "" ? { etag } : {}),
      ...(finite(size) ? { size } : {}),
      ...(finite(updatedAt) ? { updatedAt } : {}),
      visibility,
      inherited,
      exception,
      readOnly,
    });
  }
  const pageFolders: ManifestFolder[] = [];
  for (const folder of folders) {
    if (!folder || typeof folder !== "object") return null;
    const { path, visibility } = folder as Record<string, unknown>;
    if (typeof path !== "string" || !isVisibility(visibility)) return null;
    pageFolders.push({ path, visibility });
  }
  return { entries: pageEntries, folders: pageFolders, cursor, truncated: false, manifestUsable: true };
}

/** One page through the gateway with the console grant, or `null` for "ask the control plane". */
export async function treeThroughGateway(options: {
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  cursor: string | undefined;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ManifestPage | null> {
  const answer = await postWithGrant({
    url: options.url,
    token: options.token,
    body: JSON.stringify(options.cursor === undefined ? {} : { cursor: options.cursor }),
    timeoutMs: options.timeoutMs ?? GATEWAY_TREE_TIMEOUT_MS,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  return answer?.status === 200 ? treeAnswer(answer.body) : null;
}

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
  /** The mark of the list already here, `""` for none. Absent: the answer is not marked. */
  known?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ManifestPage | null> {
  const { known } = options;
  let mark: string | null = null;
  const answer = await postWithGrant({
    url: options.url,
    token: options.token,
    body: JSON.stringify(options.cursor === undefined ? {} : { cursor: options.cursor }),
    timeoutMs: options.timeoutMs ?? GATEWAY_TREE_TIMEOUT_MS,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    // A phone's runtime cannot mark an answer, so it reads it as JSON, as before.
    ...(known === undefined || options.cursor !== undefined || !canMark()
      ? {}
      : {
          read: async (response: Response) => {
            const bytes = await response.arrayBuffer();
            mark = response.status === 200 ? await markOf(bytes) : null;
            // The same list: not worth making a hundred thousand objects of.
            if (mark !== null && mark === known) return null;
            return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
          },
        }),
  });
  if (answer?.status !== 200) return null;
  if (mark !== null && mark === known) {
    return { entries: [], folders: [], cursor: null, truncated: false, manifestUsable: true, same: true };
  }
  const page = treeAnswer(answer.body);
  // One page or no mark: the first page of several says nothing of the rest.
  return page === null || mark === null || page.cursor !== null ? page : { ...page, mark };
}

const canMark = (): boolean => globalThis.crypto?.subtle !== undefined && typeof TextDecoder === "function";

/** SHA-256 of the answer as it came. */
async function markOf(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * One page of a device's walk, from the workspace's object through the gateway first and the control plane's
 * `syncManifest` when the gateway does not answer. A walk stays on the road its first page took (`via`, per
 * workspace): the two roads' cursors are not each other's, so a gateway page that fails mid-walk fails the walk, an
 * interrupted and unpruned run, rather than handing its cursor to the control plane.
 */
export async function manifestGatewayFirst<Page>(options: {
  workspaceId: string;
  cursor: string | undefined;
  known?: string;
  via: Map<string, "gateway" | "convex">;
  gateway: ((args: { workspaceId: string; cursor?: string; known?: string }) => Promise<ManifestPage | null>) | undefined;
  control: (cursor: string | undefined) => Promise<Page>;
}): Promise<ManifestPage | Page> {
  const { workspaceId, cursor, known, via, gateway } = options;
  const tryGateway = gateway !== undefined && (cursor === undefined || via.get(workspaceId) === "gateway");
  if (tryGateway) {
    const page = await gateway({ workspaceId, ...(cursor === undefined ? {} : { cursor }), ...(known === undefined ? {} : { known }) }).catch(() => null);
    if (page != null) {
      via.set(workspaceId, "gateway");
      return page;
    }
    if (cursor !== undefined) throw new Error("the gateway's tree page failed mid-walk");
  }
  via.set(workspaceId, "convex");
  return await options.control(cursor);
}

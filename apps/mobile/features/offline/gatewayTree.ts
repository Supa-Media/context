/**
 * A page of a workspace's whole tree through the gateway's `POST /files/tree`
 * (`apps/mcp/src/live/treeManifestRoute.js`): judged and drawn in the
 * workspace's object, one hop from a browser tab. Nothing else lists a workspace (SUPA-93).
 *
 * `null` means the gateway gave no page: no grant, a refusal, a network failure, or a body this build cannot read. The
 * walk fails, what the device holds stays, and it is asked again.
 *
 * Fields are read by name, never spread, and a page with anything malformed is
 * refused whole rather than drawn in part.
 *
 * A whole list's first page may carry a `marker`, and an ask with it answers
 * only what changed since (`changesThroughGateway`, SUPA-203).
 */

import { postWithGrant } from "./folderTransport";
import { isObjectMarker } from "./mirrorListing";
import type { ChangesPage, ManifestEntry, ManifestFolder, ManifestPage } from "./mirrorSync";
import type { Visibility } from "../console/files/types";

/** One page of ten thousand names is a large body: longer than a folder page. */
export const GATEWAY_TREE_TIMEOUT_MS = 15_000;

/** `POST /files/tree` on the gateway that serves `mcpEndpoint`, or `null`. The grant names the workspace, unless `slug` does. */
export function treeUrl(mcpEndpoint: string, slug: string | null = null): string | null {
  let parsed: URL;
  try {
    parsed = new URL(mcpEndpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return `${parsed.origin}${slug === null ? "" : `/@${encodeURIComponent(slug)}`}/files/tree`;
}

const isVisibility = (value: unknown): value is Visibility => typeof value === "string" && value !== "";
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The files and folders of an answer, or `null` where any is malformed. */
function namedIn(entries: unknown, folders: unknown): { entries: ManifestEntry[]; folders: ManifestFolder[] } | null {
  if (!Array.isArray(entries) || !Array.isArray(folders)) return null;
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
  return { entries: pageEntries, folders: pageFolders };
}

/** The gateway's answer as a manifest page, or `null` for a body this build cannot read. */
export function treeAnswer(body: unknown): ManifestPage | null {
  if (!body || typeof body !== "object") return null;
  const { entries, folders, cursor, truncated, manifestUsable, marker, unsure } = body as Record<string, unknown>;
  const named = namedIn(entries, folders);
  if (named === null) return null;
  if (cursor !== null && typeof cursor !== "string") return null;
  if (truncated !== false || manifestUsable !== true) return null;
  return {
    ...named,
    cursor,
    truncated: false,
    manifestUsable: true,
    ...(isObjectMarker(marker) ? { since: 0, privacy: marker } : {}),
    ...(unsure === true ? { unsure: true } : {}),
  };
}

/** "Take the whole list", as the device's copy reads it. */
export const WHOLE_LIST: ChangesPage = {
  full: true, entries: [], folders: [], gone: [], goneFolders: [], since: 0, after: "", more: false, privacy: null, manifestUsable: true,
};

/** What changed, as the gateway said it. Anything this build cannot read whole is a whole list, never changes in part. */
export function changesAnswer(body: unknown): ChangesPage {
  if (!body || typeof body !== "object") return WHOLE_LIST;
  const { changes, entries, folders, gone, goneFolders, marker, manifestUsable } = body as Record<string, unknown>;
  if (changes !== true || manifestUsable !== true || !isObjectMarker(marker)) return WHOLE_LIST;
  const named = namedIn(entries, folders);
  const paths = (value: unknown): value is string[] => Array.isArray(value) && value.every((path) => typeof path === "string");
  if (named === null || !paths(gone) || !paths(goneFolders)) return WHOLE_LIST;
  return { full: false, ...named, gone, goneFolders, since: 0, after: "", more: false, privacy: marker, manifestUsable: true };
}

/**
 * What changed since `marker`. A gateway that will not answer this ask (a 400 from one older than it, a refusal) is a
 * whole list, by whichever road serves one. **Throws** where it only could not answer now (busy, an error, no network):
 * the caller keeps its copy and its marker and asks again, since a whole list is what a busy object can least afford.
 */
export async function changesThroughGateway(options: {
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  marker: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ChangesPage> {
  const answer = await postWithGrant({
    url: options.url,
    token: options.token,
    throwNotMember: true,
    body: JSON.stringify({ since: options.marker }),
    timeoutMs: options.timeoutMs ?? GATEWAY_TREE_TIMEOUT_MS,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  // A 200 whose body never finished, or was a network's sign-in page, is no answer either.
  const unread = answer?.status === 200 && answer.body === null;
  if (answer === null || unread || answer.status >= 500 || answer.status === 408 || answer.status === 429) {
    throw new Error("the gateway did not say what changed");
  }
  return answer.status === 200 ? changesAnswer(answer.body) : WHOLE_LIST;
}

/** One page through the gateway with the console grant, or `null` where it gave none. A person who is no member is the grant's own refusal (`pinnedReach.ts`). */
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
    throwNotMember: true,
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
 * One page of a walk. A walk is only ever this road's: a page that fails fails the walk, an interrupted and unpruned
 * run, and the copy keeps what it holds. A later page is asked for once more first, so a long walk is not lost to one
 * dropped answer.
 */
export async function treePage(options: {
  workspaceId: string;
  cursor: string | undefined;
  known?: string;
  gateway: (args: { workspaceId: string; cursor?: string; known?: string }) => Promise<ManifestPage | null>;
}): Promise<ManifestPage> {
  const { workspaceId, cursor, known, gateway } = options;
  const ask = () => gateway({ workspaceId, ...(cursor === undefined ? {} : { cursor }), ...(known === undefined ? {} : { known }) }).catch(() => null);
  const first = await ask();
  if (first !== null) return first;
  const again = cursor === undefined ? null : await ask();
  if (again === null) throw new Error("the gateway's tree page failed");
  // A retried page may have crossed a change. Do not seed incremental sync from this walk.
  return { ...again, unsure: true };
}

/** What changed since a cursor: the object's own marker, or, for a cursor from anywhere else, the whole list. */
export async function changesSince(options: {
  workspaceId: string;
  cursor: { privacy: string };
  gateway: (args: { workspaceId: string; marker: string }) => Promise<ChangesPage>;
}): Promise<ChangesPage> {
  const { workspaceId, cursor, gateway } = options;
  return isObjectMarker(cursor.privacy) ? await gateway({ workspaceId, marker: cursor.privacy }) : WHOLE_LIST;
}

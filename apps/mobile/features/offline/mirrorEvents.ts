/**
 * The messages between the mirror's sync and the console's file tree.
 *
 * - **Listed**: a context's metadata was just committed to its index, so a
 *   tree drawn from the index is out of date. `mirrorSync.ts` says it (through
 *   `useMirrorSync`); the file browser listens and redraws from the index.
 * - **Notes changed**: new bodies of a context's notes were just committed —
 *   a sync fetched them, or a folder list put back the note it wrote. The
 *   folder lists, which read frontmatter from bodies, listen; the tree, which
 *   is drawn from metadata alone, does not need to.
 * - **Refresh requested**: somebody opened a context, or something said its
 *   files changed, and its tree should be re-listed now rather than at the
 *   next five-minute pass. The file browser asks; `useMirrorSync` answers with
 *   a metadata-only walk, which does not wait behind any body download.
 *
 * - **Folder requested**: a project List or Board opened on a folder, whose
 *   notes should be current now rather than whenever the whole-context pass
 *   reaches them. `useMirrorSync` answers with `freshenFolder`.
 *
 * Module-level rather than context: one sync hook and any number of browsers
 * share it, and neither owns the other. It carries workspace ids and, for a
 * folder request, the folder's own path — never a note's, never a body.
 */

type Listener = (workspaceId: string) => void;

/**
 * A refresh asked for because something somewhere changed (the tree signal), not because somebody is looking: a
 * browser tab's folders on screen are live already, so such a walk only keeps Home, pins and recents current, and
 * is held to `TREE_SIGNAL_FLOOR_MS` (`useMirrorSync.ts`). On 2026-12-16 every open @supa tab re-walked the whole
 * tree every ten seconds as bots wrote, and the workspace object spent most of its time answering those walks.
 * A device that keeps a copy holds it to `FEED_PASS_FLOOR_MS` (`feedPasses.ts`).
 */
export interface RefreshRequest {
  background?: boolean;
  /**
   * This person just changed the context's files here. A device lists it at once, so Home and the rest of what is
   * drawn from its copy show the change without waiting out the background floor. A browser tab ignores it: it keeps
   * no copy, and its folders on screen are live.
   */
  own?: boolean;
}
type RefreshListener = (workspaceId: string, request: RefreshRequest) => void;

const listed = new Set<Listener>();
const requested = new Set<RefreshListener>();
const notes = new Set<Listener>();
const folders = new Set<(workspaceId: string, folder: string) => void>();

export function publishMirrorListed(workspaceId: string): void {
  for (const listener of [...listed]) listener(workspaceId);
}

export function onMirrorListed(listener: Listener): () => void {
  listed.add(listener);
  return () => listed.delete(listener);
}

export function publishMirrorNotesChanged(workspaceId: string): void {
  for (const listener of [...notes]) listener(workspaceId);
}

export function onMirrorNotesChanged(listener: Listener): () => void {
  notes.add(listener);
  return () => notes.delete(listener);
}

let lastRequested: string | null = null;

export function requestMirrorRefresh(workspaceId: string, request: RefreshRequest = {}): void {
  lastRequested = workspaceId;
  for (const listener of [...requested]) listener(workspaceId, request);
}

/**
 * The context a refresh was last asked for, whether or not anybody was
 * listening yet: a console's first request can come before the sync hook has
 * subscribed, or before it is online, and it asks again from this.
 */
export function lastMirrorRefreshRequest(): string | null {
  return lastRequested;
}

export function onMirrorRefreshRequest(listener: RefreshListener): () => void {
  requested.add(listener);
  return () => requested.delete(listener);
}

export function requestMirrorFolder(workspaceId: string, folder: string): void {
  for (const listener of [...folders]) listener(workspaceId, folder);
}

export function onMirrorFolderRequest(listener: (workspaceId: string, folder: string) => void): () => void {
  folders.add(listener);
  return () => folders.delete(listener);
}

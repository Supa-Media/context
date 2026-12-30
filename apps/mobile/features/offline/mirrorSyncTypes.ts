import type { CacheScope } from "./keys";
import type { IncompleteReason, Needed } from "./mirror";
import type { MirrorStore } from "./mirrorStoreCore";
import type { OpenNote, Visibility } from "../console/files/types";

/** What the mirror's sync (`mirrorSync.ts`) is given, asks for and reports. Types only. */

/** One `syncManifest` entry. Mirrors `ManifestEntry` in `apps/convex/functions/lib/fileOps.ts`. */
export interface ManifestEntry {
  path: string;
  etag?: string;
  size?: number;
  updatedAt?: number;
  visibility: Visibility;
  inherited: Visibility;
  exception: boolean;
  readOnly: boolean;
}

/** One `syncManifest` folder. Mirrors `ManifestFolder` in `lib/fileOps.ts`. */
export interface ManifestFolder {
  path: string;
  visibility: Visibility;
}

export interface ManifestPage {
  entries: ManifestEntry[];
  /**
   * Every folder the tree would draw at this clearance, empty ones included.
   * Absent from a server older than the field, and then the folders are
   * whatever the paths imply.
   */
  folders?: ManifestFolder[];
  cursor: string | null;
  truncated: boolean;
  manifestUsable: boolean;
  /** First page of a tree table walk: where a catch-up after it starts. */
  since?: number;
  /** First page of a tree table walk: the `privacy.md` version it was judged by, or the object's marker (`isObjectMarker`). */
  privacy?: string | null;
  /** The server is not sure this page is whole: the first page's marker is not kept. */
  unsure?: boolean;
  /** A whole list in one page: its mark (`gatewayTree.ts`), to hold the next one against. */
  mark?: string;
  /** The list is word for word the one asked about, so nothing of it is here. */
  same?: true;
}

/** One page of the server's change log. Mirrors `TreeChangesResult` on the server. */
export interface ChangesPage {
  full: boolean;
  entries: ManifestEntry[];
  folders: ManifestFolder[];
  gone: string[];
  goneFolders: string[];
  since: number;
  after: string;
  more: boolean;
  privacy: string | null;
  manifestUsable: boolean;
}

/** One `readNotes` result. Mirrors `BatchRead` in `lib/fileOps.ts`. */
export type BatchRead =
  | { path: string; outcome: "read"; note: OpenNote & { encrypted?: boolean } }
  | { path: string; outcome: "error"; code: string; message: string }
  | { path: string; outcome: "deferred" };

export interface MirrorProgress {
  /** Notes the manifest listed — the denominator of "340 of 1,204". */
  total: number;
  /** On this device at their current version: already current, or fetched by this run. */
  done: number;
}

export interface MirrorSyncDeps {
  store: MirrorStore;
  /** Must reject rather than hang — the caller wraps the Convex action in a timeout. */
  manifest: (workspaceId: string, cursor: string | undefined, known?: string) => Promise<ManifestPage>;
  /** What changed since a cursor (`syncTreeChanges`). Absent: every run walks. Must reject rather than hang. */
  changes?: (workspaceId: string, cursor: { since: number; after: string; privacy: string }) => Promise<ChangesPage>;
  /** What changed was not all learned (the object busy, no network): the marker stands, and is to be asked with again soon. */
  onUnanswered?: (workspaceId: string) => void;
  readNotes: (workspaceId: string, paths: string[]) => Promise<BatchRead[]>;
  /**
   * Whether this device keeps a note's body (`downloadChoice.ts`): `false`
   * for Archive and for a workspace kept online only. Absent: every note.
   * A note it does not keep is still listed, never fetched, and a body it
   * already holds is dropped unless local work is based on it.
   */
  keepsBody?: (workspaceId: string, path: string) => boolean;
  /** Whether this workspace is online only on this device now. A catch-up is only from a walk under the same choice. */
  onlineOnly?: (workspaceId: string) => boolean;
  /** Which versions local work is based on, asked before every write-back. */
  needed: (workspaceId: string) => Promise<Needed>;
  /** The session this run belongs to, as `epoch.ts` numbers it. */
  epoch: number;
  mine: () => boolean;
  now: () => number;
  onProgress?: (workspaceId: string, progress: MirrorProgress) => void;
  /** Every path and folder, no bodies, is in the index: the tree redraws before notes arrive. */
  onListed?: (workspaceId: string) => void;
  /** This run committed new note bodies, which `onListed` came before. */
  onFetched?: (workspaceId: string) => void;
  /** A catch-up found nothing changed, so nothing was written: the copy is current as of now. */
  onChecked?: (workspaceId: string) => void;
  /** Tests only. */
  batchSize?: number;
  concurrency?: number;
  maxPages?: number;
}

export interface MirrorRun {
  workspaceId: string;
  scope: CacheScope;
  complete: boolean;
  incomplete?: IncompleteReason;
  fetched: number;
  pruned: number;
  remaining: number;
  /** The session ended part-way and nothing more was written. */
  aborted?: boolean;
}

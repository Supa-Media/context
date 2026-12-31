/**
 * The durable collaboration controller's public shapes: its status, the
 * collaboration handle the editor sees, the gateway request and response, and
 * the options a controller starts with. Kept beside `durable.ts` so the
 * controller itself stays within the repository's file-size limit.
 */

import type { CacheScope } from "../../offline/keys";
import type { openStore } from "../../offline/store";
import type { SharedDoc } from "../presence/sharedDoc";
import type { Recovery } from "./offlineDraft";

export type DurableStatus =
  | "loading"
  | "offline"
  | "storing"
  | "local"
  | "syncing"
  | "saved"
  | "error"
  | "unavailable"
  | "revoked";

/**
 * Why words are not on their way: sync is turning requests away (`refused`) and they go once it is back,
 * this person can no longer write the note (`revoked`) and their kept draft stays on the device, an early
 * draft waits offline (`offline`), the note is unavailable (`unavailable`), sync failed (`error`), the
 * device could not store it (`unstored`), or early typing was refused and discarded (`discarded`).
 */
export type Unsynced = "refused" | "revoked" | "offline" | "unstored" | "unavailable" | "error" | "discarded";

export interface DurableCollaboration {
  mode: "durable";
  ready: boolean;
  status: DurableStatus;
  pending: number;
  etag: string | null;
  documentId: string | null;
  text: string;
  revision: string;
  recovery?: Recovery;
  legacyAdopted?: { path: string; text: string; baseEtag: string };
  /**
   * Not ready, and taking typing anyway: an offline draft over the version on
   * screen (`offlineDraft.ts`). The editor is editable as plain text, and binds
   * to the shared document once `ready`.
   */
  drafting?: boolean;
  /** Apply a local Yjs update received from a native guest replica. */
  onUpdate: (documentId: string, update: string) => boolean;
  onChange: (text: string) => void;
  onVersionedChange: (text: string, baseSnapshot: string) => string | void;
  repair: () => void;
  message?: string;
  /** The server's sentence for a refusal it will not take (a delegate seat), shown instead of a status. */
  refusal?: string;
  unsynced?: Unsynced;
  shared: SharedDoc | null;
  subscribeLiveUpdates?: (listener: (frame: LiveUpdate) => void) => () => void;
  receiveLiveUpdate?: (documentId: string, update: string) => boolean;
}

export interface LiveUpdate { documentId: string; update: string }

export interface CollaborationResponse {
  documentId: string;
  update: string;
  text: string;
  etag: string;
  applied?: boolean;
  pendingDependencies?: boolean;
}

export interface CollaborationTransport {
  /**
   * A bearer for the gateway. `rejected` names a token the gateway just
   * refused, so the shared cache replaces it once rather than on every call.
   */
  mint: (rejected?: string) => Promise<string>;
  request: (token: string, body: { path: string; documentId?: string; update?: string; replacement?: { expectedEtag: string; text: string; unseen?: boolean } }) => Promise<CollaborationResponse>;
}

export interface DurableControllerOptions {
  workspaceId: string;
  path: string;
  scope: CacheScope;
  initialText: string;
  /**
   * What the editor is showing now, and the version it is: a draft typed
   * before the first read is merged against it. Asked when typing starts, not
   * when the note opens, since a cached copy can be replaced by the bucket's
   * newer one in between, and a draft based on the older version would undo
   * whatever changed since.
   */
  base?: () => { text: string; etag: string | null };
  /** How long the first read may take before typing is taken as a draft; `DRAFT_WAIT_MS`. */
  draftWaitMs?: number;
  /**
   * When the gateway refuses this person's right to edit the note (`401`/`403`), throw away early typing created
   * before the note was authorized (`Recovery.early` or this opening's connecting draft), keeping older offline,
   * review and legacy drafts as before (`notes.keep-early-typing`, SUPA-392).
   */
  dropEarlyDraftOnRevoked?: boolean;
  legacyDraft?: { baseline: string; desired: string; baseEtag?: string | null };
  transport: CollaborationTransport;
  onText: (text: string) => void;
  onState: (state: { status: DurableStatus; pending: number; etag: string | null; documentId: string | null; ready: boolean; drafting: boolean; text: string; unsynced?: Unsynced; refusal?: string; recovery?: Recovery; legacyAdopted?: { path: string; text: string; baseEtag: string } }) => void;
  online?: () => boolean;
  store?: ReturnType<typeof openStore>;
  now?: () => number;
  canWrite?: () => boolean;
  /**
   * The note at this path is a different document from the one this device
   * holds, and the record has been replaced; build a fresh controller. See
   * `adoptGeneration`.
   */
  onRestart?: () => void;
  /** Sending a closed note's unsent typing, not an editor's; see `closedNotes.ts`. */
  background?: true;
}

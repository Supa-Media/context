import type { DeviceNames } from "../deviceNames";
import type { Cached, Draft } from "../cache";
import type { MirroredTree } from "../mirror";
import type { Outbox, OutboxCounts, PendingWrite } from "../outbox";
import type { DrainReport } from "../sync";
import type { Reachability } from "../copy";
import type { KeptTyping } from "../../console/collaboration/record";
import type { FolderListing, OpenNote } from "../../console/files/types";

/*
  What `useOfflineNotes` hands the file browser, and the one timing constant
  it shares with its callers. Moved out of `useOfflineNotes.ts`, which
  re-exports all of it; "the file comment" below means that file's.
*/

/** A second of typing is what a crash may cost. See the file comment. */
export const PERSIST_DEBOUNCE_MS = 1_000;

export interface OfflineNotes {
  /** The queue has been read back off the store. Nothing acts before this. */
  ready: boolean;
  /** Whether anything here survives the app closing. */
  durable: boolean;
  /**
   * Whether this device's copy answers first (`deviceFirst.ts`): the phone and
   * desktop apps. Absent means server-first, as a browser tab is.
   */
  deviceFirst?: boolean;
  /**
   * A browser tab shows the copy of a note it opened before, read-only, while the current version is asked
   * (`app.browser-copy`, SUPA-272 option C). Absent or false: server-first, as before.
   */
  browserCopy?: boolean;
  reachability: Reachability;
  outbox: Outbox;
  counts: OutboxCounts;
  ownCounts?: OutboxCounts;

  /** Remember what the bucket just said. */
  rememberNote: (note: OpenNote) => void;
  /**
   * Move a cached note onto text and an etag that were just written.
   *
   * Separate from `rememberNote` because a save result carries neither the
   * visibility fields nor the read-only flag, and inventing them would put
   * wrong access markers on a note read offline. A note that is not cached
   * stays uncached: the next read will fetch the real thing.
   */
  rememberBody: (body: { path: string; text: string; etag: string; rawEtag?: string }) => void;
  rememberListing: (listing: FolderListing) => void;
  cachedNote: (path: string) => Promise<Cached<OpenNote> | null>;
  cachedListing: (path: string) => Promise<Cached<FolderListing> | null>;
  /**
   * Every folder's listing this device holds for `workspaceId`, from the
   * mirror's index in one pass — what the tree is drawn from before, and
   * instead of, asking the bucket folder by folder. `null` with no mirror, at
   * an unknown clearance, or for any context but the one this hook is for.
   * `listedAt` is when the walk behind it started; `complete` is whether that
   * walk named everything, so a folder it does not name is gone.
   */
  cachedTree: (workspaceId: string) => Promise<MirroredTree | null>;
  /**
   * The same for `folders` alone, read from the phone's database without the
   * rest of the workspace (`mirrorFolders.ts`). `undefined` where this device
   * cannot answer by folder, and `cachedTree` is asked.
   */
  cachedFolders: (workspaceId: string, folders: readonly string[]) => Promise<MirroredTree | undefined>;
  /** Every note and folder on this device by name, or `undefined` as above. */
  cachedNames: (workspaceId: string) => Promise<DeviceNames | undefined>;
  /**
   * The body a three-way merge may use as the ancestor of a draft typed on
   * `baseEtag` — see `mirroredAncestor`. Not `cachedNote`: that is the newest
   * copy, for reading, and the newest copy is exactly what the ancestor is not
   * once the bucket has moved on.
   */
  ancestorFor: (
    path: string,
    baseEtag: string | null,
  ) => Promise<{ text: string; etag: string } | null>;
  /**
   * The mirror's copy of a note, for showing while the bucket is asked — and
   * `null` on a device with no mirror. Deliberately not the bounded cache: a
   * copy of what somebody happened to open is not what a whole-context mirror
   * reconciled minutes ago is, and the online open that would show it did not
   * do so before the mirror existed.
   */
  instantCopy: (path: string) => Promise<Cached<OpenNote> | null>;
  /**
   * Drop the cached copy of one note.
   *
   * The only *removal* on the copy side of this interface, and it exists for
   * the one case where a cached body is not a disposable derivative but a
   * plaintext this device has been asked to stop holding: a note that has just
   * become ciphertext. Every other reduction of the cache is `sweep`'s bounds
   * or `forgetWorkspace`, both of which act on a whole store rather than on a
   * note somebody named.
   *
   * Unlike `cachedNote`, this is **not** gated on the session's clearance: it
   * clears every clearance's copy (`clearNote`), because the copy this has to
   * take may have been filed under one this session cannot even read.
   */
  forgetNote: (path: string) => void;

  /** The unsaved, un-queued draft for a note, if there is one. */
  savedDraft: (path: string) => Promise<Draft | null>;
  /** Untitled notes whose words are on this device and whose first save nothing has confirmed. */
  keptNewNotes: () => Promise<Draft[]>;
  /** Words a save failed for after their note was left, from this visit or an earlier one. */
  unsentDrafts: () => Promise<Draft[]>;
  /** Every path words on this device are filed under (drafts and the queue): no new or moved note may take one. */
  draftPaths: () => Promise<string[]>;
  /**
   * The words this device's sync record holds for a shared note and the server has not confirmed
   * (`collaboration/record.ts`): the third place waiting work can be, beside the queue and the draft.
   */
  keptTyping: (path: string) => Promise<KeptTyping | null>;
  /** The server just read `note` at this path: a record there of an earlier note is set aside (`collaboration/replacedNote.ts`). */
  noteAnswered: (path: string, note: { text: string; etag: string }) => Promise<void>;
  /** The draft to put back in `note` as it opens, if it holds words found nowhere else (`oldDraft.ts`). */
  draftFor: (path: string, note: { text: string; etag: string }) => Promise<Draft | null>;
  /**
   * The note's sync record moved: its older draft goes, once the record as stored on this device holds all its
   * words. `took`: the text the note joined live sync with, when the record no longer says.
   */
  handOverDraft: (path: string, took?: string) => Promise<void>;
  rememberDraft: (draft: Draft) => void;
  /**
   * Write a draft now and answer once it is on the device. For a copy that replaces another: `rememberDraft`
   * waits for the typing to pause. Refused where other words are already filed under that path.
   */
  storeDraft: (draft: Draft) => Promise<void>;
  /** Whether words may still be sent from here: not once the person has signed out, or begun to. */
  maySave: () => boolean;
  /**
   * Keep words whose save failed after their note was left, marked `unsent` for `unsentDrafts`, and answer what is kept:
   * more than was given where the note's draft has gone on from it, `null` where it holds something else.
   */
  keepUnsent: (draft: Draft) => Promise<string | null>;
  forgetDraft: (path: string) => void;
  /**
   * A save of `written` landed. The device copy goes only if it holds nothing
   * newer: text typed while the save was out (`newer`, or a draft still
   * waiting to be written down) is kept, re-based on `base`, the version it
   * now sits on. Forgetting it outright left those keystrokes in memory only
   * until the next autosave, lost to a crash, reload or closed tab.
   */
  settleDraft: (settled: { path: string; written: string; base: string; newer?: string }) => void;

  pendingFor: (path: string) => PendingWrite | undefined;
  /** Queue a save that cannot be made now. */
  queueSave: (save: { path: string; text: string; baseEtag: string | null }) => void;
  /** The person took the bucket's version: the queued draft goes. */
  dropQueued: (path: string) => void;
  /** Clear only the exact legacy entry acknowledged by collaboration. */
  adoptLegacy: (adoption: { path: string; text: string; baseEtag: string }) => void;
  /** The person kept theirs: re-base onto the version they were shown. */
  keepQueued: (path: string) => void;
  /** Put a parked refusal back in the queue, unchanged. */
  retryQueued: (path: string) => void;

  /*
    Renames, moves, archives, deletes and new folders — `PendingOp`. Every one
    of these takes the path *as the console shows it*; where that is a note
    this device has renamed, the queue knows the bucket's name for it
    (`serverPathOf`) and the callers never have to.
  */
  /** The bucket's name for a note this device may have renamed. */
  serverPathOf: (path: string) => string;
  /** Where the console shows a bucket path this device may have renamed. */
  localPathOf: (path: string) => string;
  /**
   * A save of this note reached the bucket directly: its queued edit is done,
   * and whatever was queued to happen to the note next follows the version the
   * save produced. Not `dropQueued` — that lets a create go, and with it
   * everything waiting on the create.
   */
  landedQueued: (path: string, etag: string, created: boolean) => void;
  /** Whether an action on this path (a folder, with `folder`) has to go through the queue, even online. */
  routesThroughQueue: (path: string, folder?: boolean) => boolean;
  /** Whether the queue is holding this name — see `claimedPaths`. */
  claims: (path: string) => boolean;
  /**
   * A link's press, written to the queue before it is sent (`linkedCreate.ts`), and left alone by every drain until
   * `releaseLinked`. Answers the press to send: an earlier one still waiting for this name keeps its own.
   */
  holdLinked: (save: { path: string; text: string }) => Promise<number>;
  /** The send of a held press is over: `landed` and `discard` leave nothing waiting, `keep` sends it again later. */
  releaseLinked: (pressedAt: number, how: "keep" | "discard" | { etag: string }) => void;
  /** The create waiting for this path, if the note exists only on this device. */
  pendingCreate: (path: string) => PendingWrite | undefined;
  /**
   * Queue a rename or move. `etag` is the note's version as the device has it;
   * `false` when the queue would not take it — see `queueMove`.
   */
  queueMove: (move: { from: string; to: string; etag: string | null }) => QueuedOp;
  /**
   * Queue a delete or archive. `dropped` is a create that was never sent and is
   * now gone — the caller offers it back with `restoreCreate`.
   */
  queueRemoval: (removal: {
    kind: "trash" | "archive";
    path: string;
    etag: string | null;
  }) => QueuedOp & { dropped?: PendingWrite };
  queueFolder: (path: string) => QueuedOp;
  /**
   * Queue a folder's rename or move, sent after everything queued inside it.
   * `false` when it would nest with another folder's op, or land on a name the
   * queue holds — see `queueFolderMove` in `outbox.ts`.
   */
  queueFolderMove: (move: { from: string; to: string }) => QueuedOp;
  /** Queue a folder's delete or archive, sent after everything queued inside it. */
  queueFolderRemoval: (removal: { kind: "trash" | "archive"; path: string }) => QueuedOp;
  /*
    Pictures kept on this device (`devicePictures.ts`). A browser tab keeps
    none: `keepPicture` and `queuePicture` answer `false` there, and
    `devicePicture` `null`.
  */
  /** Keep a picture a note here has shown. */
  keepPicture: (leaf: string, src: string) => void;
  /** A picture this device keeps, at this session's clearance, or `null`. */
  devicePicture: (leaf: string) => Promise<string | null>;
  /** Keep a picture pasted offline, to be sent when the connection is back. */
  queuePicture: (picture: { leaf: string; src: string; contentType: string }) => Promise<boolean>;
  /** Send every picture pasted here offline; stops at the first failure. */
  sendPictures: (
    send: (picture: { bytes: ArrayBuffer; contentType: string }) => Promise<string>,
  ) => Promise<{ sent: number; failed: boolean }>;
  /** Take an op back, or discard a parked one. */
  dropOp: (id: string) => void;
  /** A refused op, back in the queue because a person asked. */
  retryOp: (id: string) => void;
  /** "Do it anyway" — against the version the conflict reported. */
  overrideOp: (id: string) => void;
  /** The undo of a delete that dropped an unsent create. */
  restoreCreate: (write: PendingWrite) => void;
  /** The id of the op this queue holds on a bucket path, for an undo. */

  /** Try to empty the queue now. A no-op while one is already running. */
  drain: () => void;
  /** What the last drain did, for the console to report. `null` until one runs. */
  lastDrain: DrainReport | null;
}

/**
 * What queueing an op answered. `undo` puts the queue back exactly as it was
 * before the press, and answers `false` when it no longer can — the op is on
 * its way to the bucket or already there, or something else in the queue has
 * moved since — so a caller never says "undone" about something that was not.
 */
export interface QueuedOp {
  ok: boolean;
  undo?: () => boolean;
}

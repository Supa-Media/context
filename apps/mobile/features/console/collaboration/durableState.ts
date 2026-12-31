import * as Y from "yjs";
import { fromBase64, type SharedDoc } from "../presence/sharedDoc";
import type { DurableControllerOptions, DurableStatus, Unsynced } from "./durableContract";
import type { KeyValueStore } from "../../offline/memory";
import { documentIdOf, type Recovery } from "./offlineDraft";
import type { Persisted } from "./record";
import { applyTextEdits } from "./textEdits";
import { mergeTyping } from "./unseenWords";

/** Put the legacy full-file marker on the device before the first read; true when that write failed. */
export async function writeLegacyMarker(
  store: KeyValueStore,
  key: string,
  record: Persisted,
  legacyDraft: unknown,
): Promise<boolean> {
  if (legacyDraft === undefined || record.snapshot !== "" || record.pending.length !== 0 || record.documentId !== null) return false;
  try {
    // Keep the empty snapshot sentinel intact so the authoritative response remains the first Yjs content.
    await store.set(key, JSON.stringify(record));
    return false;
  } catch {
    return true;
  }
}

export function newId(now: () => number): string {
  return `${now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function recoveryAfterTurnedDown(current: Recovery, text: string, refusal: { sentence: string } | null): Recovery {
  return refusal !== null
    ? { ...current, sent: undefined, refused: { text, sentence: refusal.sentence } }
    : { ...current, sent: undefined, refused: undefined };
}

/** The replacement a recovery sends, anchored on the read-first server answer when early typing has one. */
export function recoveryRequest(
  recovery: Recovery,
  pending: readonly { update: string }[],
  early: EarlyRead | null,
): {
  baseEtag: string | null | undefined;
  text: string;
  folded: boolean;
  prepared?: { baseline: string; desired: string; baseEtag: string };
} {
  const earlyPrepared = recovery.early === true && early !== null ? earlyReplacement(recovery, pending, early) : null;
  if (recovery.sent !== undefined) {
    return { baseEtag: recovery.baseEtag, text: recovery.sent, folded: earlyPrepared?.foldsPending ?? false };
  }
  if (earlyPrepared !== null && early !== null) {
    return {
      baseEtag: early.etag,
      text: earlyPrepared.text,
      folded: earlyPrepared.foldsPending,
      prepared: { baseline: early.text, desired: earlyPrepared.text, baseEtag: early.etag },
    };
  }
  return { baseEtag: recovery.baseEtag, text: recovery.desired, folded: false };
}

/** The gateway's current note, as the read-first answer for early typing reported it. */
export interface EarlyRead { text: string; update: string; etag: string }

/**
 * The replacement text for early typing over a stored record, built on the server's current document plus any stored
 * pending updates (idempotent when the server already applied them) and the early typing's own edits. `foldsPending`
 * says the accepted replacement carries those pending words, so the queue can be cleared without sending them twice.
 */
export function earlyReplacement(
  recovery: { baseline: string; desired: string },
  pending: readonly { update: string }[],
  read: EarlyRead,
): { text: string; foldsPending: boolean } {
  const server = (): Y.Doc => {
    const doc = new Y.Doc();
    if (read.update !== "") Y.applyUpdate(doc, fromBase64(read.update));
    else doc.getText("note").insert(0, read.text);
    return doc;
  };
  let doc = server();
  let foldsPending = pending.length === 0;
  if (pending.length > 0) {
    try {
      for (const one of pending) Y.applyUpdate(doc, fromBase64(one.update));
      foldsPending = true;
    } catch {
      doc.destroy();
      doc = server();
      foldsPending = false;
    }
  }
  try {
    const text = mergeTyping(recovery.baseline, recovery.desired, doc.getText("note").toString(), false).text;
    return { text, foldsPending };
  } finally {
    doc.destroy();
  }
}

/** Updates waiting for the bucket, an offline draft counted as one. */
export function pendingCountFor(record: Persisted): number {
  return record.pending.length + (record.recovery?.offline === true ? 1 : 0);
}

/**
 * The words this note is, for the editor. Before the shared document has
 * anything in it, that is the text the editor opened with, never the empty
 * document: a failed first read used to report `""`, and the editor drew
 * the note blank a moment after it opened.
 */
export function shownTextFor(
  record: Persisted,
  refusedBase: string | null,
  seeded: boolean,
  docText: string,
  options: DurableControllerOptions,
): string {
  return record.recovery?.desired ?? refusedBase ??
    (seeded ? docText : options.base?.().text ?? options.initialText);
}

/** Set only while there are words to speak of; `refused` only while they are on the device and will go. */
export function unsyncedFor(state: {
  discarded: boolean;
  record: Persisted;
  status: DurableStatus;
  earlyTyping: boolean;
  readyState: boolean;
  persistFailed: boolean;
  refused: boolean;
  canWrite?: () => boolean;
  online?: () => boolean;
}): { unsynced?: Unsynced } {
  if (state.discarded) return { unsynced: "discarded" };
  if (state.record.recovery === undefined && state.record.pending.length === 0) return {};
  if (state.status === "revoked" || state.canWrite?.() === false) return { unsynced: "revoked" };
  if (state.earlyTyping && !state.readyState && state.record.recovery !== undefined) {
    // Early typing that cannot reach the bucket says "Not saved", not "Saving soon".
    if (state.persistFailed) return { unsynced: "unstored" };
    if (state.status === "error") return { unsynced: "error" };
    if (!(state.refused && state.online?.() !== false) && state.status === "offline") return { unsynced: "offline" };
    if (state.status === "unavailable") return { unsynced: "unavailable" };
  }
  return state.refused && !state.persistFailed && state.online?.() !== false ? { unsynced: "refused" } : {};
}

/** Whether typing before the first read can become an offline draft: see `offlineDraft.ts`. */
export function mayDraftFor(record: Persisted, options: DurableControllerOptions): boolean {
  const kept = record.recovery;
  if (kept !== undefined && kept.offline !== true) return false;
  if ((kept === undefined && options.legacyDraft !== undefined) || options.canWrite?.() === false) return false;
  const documentId = documentIdOf(kept?.baseEtag ?? options.base?.().etag) ?? record.documentId;
  return documentId !== null && (record.documentId === null || record.documentId === documentId);
}

/** Whether the note currently takes typing into an early draft. */
export function draftingFor(
  draftable: boolean,
  record: Persisted,
  options: DurableControllerOptions,
  readyState: boolean,
  stopped: boolean,
  status: DurableStatus,
): boolean {
  return draftable && mayDraftFor(record, options) && !readyState && !stopped &&
    status !== "revoked" && status !== "unavailable";
}

/** Put a draft held over the stored document into the shared document once, and clear the hold. */
export function putLateIn(doc: SharedDoc, late: { from: string; text: string } | null): null {
  if (late !== null) applyTextEdits(doc.text, mergeTyping(late.from, late.text, doc.markdown(), false).gained);
  return null;
}

import type { SharedDoc } from "../presence/sharedDoc";
import type { DurableControllerOptions, DurableStatus, Unsynced } from "./durableContract";
import type { KeyValueStore } from "../../offline/memory";
import { documentIdOf, type Recovery } from "./offlineDraft";
import { snapshotTextOf, type Persisted } from "./record";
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

/** Whether an early recovery replacing a stored snapshot carries that snapshot's pending updates in its text. */
export function foldedStoredPending(
  recovery: { early?: true; baseEtag?: string | null; baseline: string },
  record: Persisted,
): boolean {
  return recovery.early === true && record.pending.length > 0 && recovery.baseEtag === record.etag &&
    snapshotTextOf(record.snapshot) === recovery.baseline;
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

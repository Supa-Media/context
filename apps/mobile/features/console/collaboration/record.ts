import * as Y from "yjs";
import { fromBase64 } from "../presence/sharedDoc";
import type { KeyValueStore } from "../../offline/memory";
import { documentIdOf, holdsDocument, keptOver, keepsEveryWord, typedOver, type Recovery } from "./offlineDraft";
import { goOnFrom } from "./unseenWords";

/** What this device keeps for one shared note: its document, the updates not confirmed yet, and any offline draft. */
export interface Persisted {
  version: 1;
  documentId: string | null;
  etag: string | null;
  snapshot: string;
  pending: { id: string; update: string }[];
  recovery?: Recovery;
  /**
   * A live-edit batch the server refused for what it changes (a delegate seat), and its sentence. While the
   * document still reads as this text, the batch is not sent again automatically; a new local edit clears it.
   */
  refusedPending?: { text: string; sentence: string };
}

/**
 * Reads the stored record for one note. A store with `getOrThrow` tells a failed read apart from an absent key;
 * a store that only has `get` reports its failures by rejecting while `null` means the key is absent.
 */
export async function readStoredRecord(key: string, store: KeyValueStore): Promise<{ raw: string | null; failed: boolean }> {
  try {
    return { raw: await (store.getOrThrow ?? store.get).call(store, key), failed: false };
  } catch {
    return { raw: null, failed: true };
  }
}

export function validRecord(value: unknown): value is Persisted {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<Persisted>;
  return (
    row.version === 1 &&
    (row.documentId === null || typeof row.documentId === "string") &&
    (row.etag === null || typeof row.etag === "string") &&
    typeof row.snapshot === "string" &&
    Array.isArray(row.pending) &&
    row.pending.every((one) => one && typeof one.id === "string" && typeof one.update === "string")
    && (row.recovery === undefined || (typeof row.recovery === "object" && typeof row.recovery.baseline === "string" && typeof row.recovery.desired === "string"))
  );
}

export function emptyRecord(): Persisted {
  return { version: 1, documentId: null, etag: null, snapshot: "", pending: [] };
}

/** The draft text stored on the device, or `null` when the record holds no draft or could not be read. */
export function storedDraftText(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return validRecord(parsed) && parsed.recovery !== undefined ? parsed.recovery.desired : null;
  } catch {
    return null;
  }
}

/**
 * Lay a draft held before the first read over the device record once it is read.
 * `kept` is the record's own draft before the held typing is merged into it.
 */
export function layHeldOverStored(raw: string | null, held: Persisted): {
  record: Persisted;
  kept: Recovery | undefined;
  late: { from: string; text: string } | null;
  clearEarly: boolean;
} {
  let record = held;
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (validRecord(parsed)) record = keptOver(parsed, held);
    } catch {
      // A malformed local record is ignored; the old draft/cache remains.
    }
  }
  const kept = record.recovery;
  let late: { from: string; text: string } | null = null;
  let clearEarly = false;
  if (held.recovery !== undefined && kept !== held.recovery) {
    const typed = typedOver(held.recovery);
    if (typed !== null && kept !== undefined) record = { ...record, recovery: goOnFrom(kept, typed) };
    else if (typed !== null && held.recovery.early === true) {
      // Kept as early typing against the editor's opened base; the read-first response anchors the replacement.
      record = { ...record, recovery: held.recovery };
    } else late = typed;
    if (kept !== undefined && kept.early !== true) clearEarly = true; // stored draft wins or merges: keep its refusal rule
  }
  return { record, kept, late, clearEarly };
}

/** A note as the server has it now, at a path this device holds a record for. */
export interface NoteNow { documentId: string; text: string; etag: string }

/** Where the record of an earlier note at `key` is kept once another has its path. */
export const supersededKey = (key: string, record: Persisted): string => `${key}::superseded::${record.documentId}`;

/** Whether `record` is of another note than the one with this document. */
export const isOfAnother = (record: Persisted, documentId: string): boolean => record.documentId !== null && record.documentId !== documentId;

/**
 * The record for the note now at this path, in place of `previous`, which was
 * showing `shown`. Typing the bucket never confirmed, if that text still
 * contains everything the bucket's note says below its title, is carried onto
 * the new document through the exact-base replacement, which is how an older
 * offline draft already reaches the bucket. The title is left out of that test
 * on purpose: a new note is created holding nothing but a placeholder heading,
 * and retitling it is the first thing anybody does — a guard that counted the
 * heading set a retitled 162-word draft aside and opened the note empty
 * (2026-09-26). A draft that would erase the new note's words is an earlier
 * note's, and stays behind in the kept record rather than overwriting
 * somebody's note. `typeOn`: the carried words take typing before they are sent.
 */
export function recordAfter(previous: Persisted, shown: string, now: NoteNow, typeOn: boolean): Persisted {
  const unsent = previous.pending.length > 0 || previous.recovery !== undefined;
  const carry = unsent && shown !== now.text && keepsEveryWord(shown, now.text);
  return {
    ...emptyRecord(),
    documentId: now.documentId,
    etag: now.etag,
    ...(carry ? {
      recovery: {
        baseline: now.text,
        desired: shown,
        baseEtag: now.etag,
        ...(typeOn ? { offline: true as const } : {}),
        ...(previous.recovery?.early === true ? { early: true as const } : {}),
      },
    } : {}),
  };
}

/** Words a note's record holds that the server has not confirmed. */
export interface KeptTyping {
  /** The whole note as it was typed. */
  text: string;
  /** The shared version (`c2.`) it was typed on. */
  etag: string;
}

/**
 * The unsent words in a note's stored record, or `null` when it holds none.
 *
 * Asked when a note opens (`useOpenNote.ts`), before its controller exists:
 * these words were in neither place the open looked for waiting work, so a
 * copy or a late server read was shown without them, and the next keystroke
 * was saved over them (SUPA-368). `null` too for words with no shared version
 * to send them against, which only the controller can decide about.
 */
export function keptTypingIn(raw: string | null): KeptTyping | null {
  if (raw === null) return null;
  let record: unknown;
  try {
    record = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!validRecord(record)) return null;
  const etag = record.recovery === undefined ? record.etag : record.recovery.baseEtag;
  if (typeof etag !== "string" || documentIdOf(etag) === null) return null;
  if (record.recovery !== undefined) return { text: record.recovery.desired, etag };
  if (record.pending.length === 0 || !holdsDocument(record.snapshot)) return null;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, fromBase64(record.snapshot));
    return { text: doc.getText("note").toString(), etag };
  } catch {
    return null;
  } finally {
    doc.destroy();
  }
}

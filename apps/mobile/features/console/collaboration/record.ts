import * as Y from "yjs";
import { fromBase64 } from "../presence/sharedDoc";
import { documentIdOf, holdsDocument, type Recovery } from "./offlineDraft";

/** What this device keeps for one shared note: its document, the updates not confirmed yet, and any offline draft. */
export interface Persisted {
  version: 1;
  documentId: string | null;
  etag: string | null;
  snapshot: string;
  pending: { id: string; update: string }[];
  recovery?: Recovery;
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

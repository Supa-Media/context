import * as Y from "yjs";
import { fromBase64 } from "../presence/sharedDoc";
import type { SharedDoc } from "../presence/sharedDoc";
import { applyTextDiff } from "./textEdits";

/**
 * Derive the update that turns `baseSnapshot` into `text` and apply it to the
 * open shared document. Throws when the snapshot cannot be read.
 */
export function applyVersionedSnapshot(shared: SharedDoc, baseSnapshot: string, text: string): void {
  const base = new Y.Doc();
  try {
    Y.applyUpdate(base, fromBase64(baseSnapshot));
    const baseText = base.getText("note").toString();
    if (baseText === text) return;
    const before = Y.encodeStateVector(base);
    const target = base.getText("note");
    applyTextDiff(target, baseText, text);
    const delta = Y.encodeStateAsUpdate(base, before);
    Y.applyUpdate(shared.doc, delta);
  } finally {
    base.destroy();
  }
}

/** Apply an update produced by the native WebView's Y.Doc; false when it cannot be read. */
export function applyNativeUpdate(shared: SharedDoc, update: string): boolean {
  try {
    Y.applyUpdate(shared.doc, fromBase64(update), "native-local");
    return true;
  } catch {
    return false;
  }
}

/** Apply bytes relayed from the live room; `null` when they are not a valid update. */
export function applyLiveUpdate(shared: SharedDoc, update: string): { changed: boolean } | null {
  try {
    const bytes = fromBase64(update);
    Y.decodeUpdate(bytes);
    const before = shared.snapshot();
    Y.applyUpdate(shared.doc, bytes, Symbol("live-remote"));
    return { changed: before !== shared.snapshot() };
  } catch {
    return null;
  }
}

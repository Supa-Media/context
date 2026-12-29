/** File waiting edits by account. */
import * as Y from "yjs";
import { fromBase64 } from "../console/presence/sharedDoc";
import { deviceOf, everyonesRecords, liveRecordWaits } from "./filed";
import type { KeyValueStore } from "./memory";
import { opsOf, parseOutbox, type PendingOp } from "./outbox";
import { FOLDER_OP_KINDS, within } from "./outboxPaths";

type Kept =
  | { in: "write"; deviceKey: string }
  | { in: "op"; deviceKey: string }
  | { in: "record"; deviceKey: string; raw: string };

export interface OlderText {
  id: string;
  kind: "text";
  path: string;
  text: string;
  baseEtag: string | null;
  kept: readonly Kept[];
}

export interface OlderChange {
  id: string;
  kind: "change";
  path: string;
  op: PendingOp;
  kept: readonly Kept[];
}

export type OlderEdit = OlderText | OlderChange;

const notePath = (path: string) => path.split("::superseded::")[0]!;

function objectFrom(raw: string | null): Record<string, unknown> | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function liveWords(raw: string): { text: string; baseEtag: string | null } | null {
  const row = objectFrom(raw);
  if (row === null) return null;
  const etag = typeof row.etag === "string" ? row.etag : null;
  const recovery = row.recovery as { desired?: unknown; baseEtag?: unknown } | undefined | null;
  if (recovery !== undefined && recovery !== null) {
    if (typeof recovery.desired !== "string") return null;
    return { text: recovery.desired, baseEtag: typeof recovery.baseEtag === "string" ? recovery.baseEtag : etag };
  }
  if (typeof row.snapshot !== "string" || row.snapshot === "" || !Array.isArray(row.pending)) return null;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, fromBase64(row.snapshot));
    for (const one of row.pending as { update?: unknown }[]) {
      if (typeof one?.update !== "string") return null;
      Y.applyUpdate(doc, fromBase64(one.update));
    }
    if (doc.store.pendingStructs !== null || doc.store.pendingDs !== null) return null;
    return { text: doc.getText("note").toString(), baseEtag: etag };
  } catch {
    return null;
  } finally {
    doc.destroy();
  }
}

export async function listOlderEdits(store: KeyValueStore, workspaceId: string): Promise<OlderEdit[]> {
  if (store.filed === undefined) return [];
  const device = deviceOf(store);
  const texts: OlderText[] = [];
  const changes: OlderChange[] = [];
  const add = (path: string, text: string, baseEtag: string | null, kept: Kept) => {
    const at = texts.findIndex((one) => one.path === path && one.text === text);
    if (at >= 0) {
      texts[at] = { ...texts[at]!, kept: [...texts[at]!.kept, kept] };
      return;
    }
    const nth = texts.filter((one) => one.path === path).length;
    texts.push({ id: `text:${path}:${nth}`, kind: "text", path, text, baseEtag, kept: [kept] });
  };
  const records = (await everyonesRecords(store)).filter(
    ({ account, parsed }) => account === null && parsed !== null && parsed.workspaceId === workspaceId,
  );
  for (const { deviceKey, parsed } of records) {
    if (parsed!.kind !== "outbox") continue;
    const box = parseOutbox(await device.get(deviceKey), workspaceId);
    for (const write of box.writes) add(write.path, write.text, write.baseEtag, { in: "write", deviceKey });
    for (const op of opsOf(box)) {
      changes.push({ id: `change:${op.id}`, kind: "change", path: op.path, op, kept: [{ in: "op", deviceKey }] });
    }
  }
  for (const { deviceKey, parsed } of records) {
    if (parsed!.kind !== "draft" && parsed!.kind !== "collaboration") continue;
    const raw = await device.get(deviceKey);
    if (raw === null) continue;
    const path = notePath(parsed!.path);
    if (parsed!.kind === "draft") {
      const draft = objectFrom(raw);
      if (typeof draft?.text !== "string") continue;
      add(path, draft.text, typeof draft.baseEtag === "string" ? draft.baseEtag : null, { in: "record", deviceKey, raw });
    } else if (liveRecordWaits(raw)) {
      const words = liveWords(raw);
      if (words !== null) add(path, words.text, words.baseEtag, { in: "record", deviceKey, raw });
    }
  }
  return [...texts, ...changes];
}

export function waitsBehind(change: OlderChange, texts: readonly OlderText[]): boolean {
  const { kind, path } = change.op;
  if (kind === "folder") return false;
  return texts.some((text) => (FOLDER_OP_KINDS.has(kind) ? within(text.path, path) : text.path === path));
}

export async function removeOlderEdit(store: KeyValueStore, edit: OlderEdit): Promise<void> {
  const device = deviceOf(store);
  for (const kept of edit.kept) {
    const raw = await device.get(kept.deviceKey);
    if (raw === null) continue;
    if (kept.in === "record") {
      if (raw === kept.raw) await device.remove(kept.deviceKey);
      continue;
    }
    const box = objectFrom(raw);
    if (box === null) continue;
    const writes = Array.isArray(box.writes) ? (box.writes as Record<string, unknown>[]) : [];
    const ops = Array.isArray(box.ops) ? (box.ops as Record<string, unknown>[]) : [];
    const leftWrites = edit.kind === "text" ? writes.filter((one) => !(one?.path === edit.path && one.text === edit.text)) : writes;
    const leftOps = edit.kind === "change" ? ops.filter((one) => one?.id !== edit.op.id) : ops;
    if (leftWrites.length === writes.length && leftOps.length === ops.length) continue;
    if (leftWrites.length === 0 && leftOps.length === 0) await device.remove(kept.deviceKey);
    else await device.set(kept.deviceKey, JSON.stringify({ ...box, writes: leftWrites, ops: leftOps }));
  }
}

export async function stillWaits(store: KeyValueStore, workspaceId: string, edit: OlderEdit): Promise<boolean> {
  return (await listOlderEdits(store, workspaceId)).some((one) =>
    one.kind === "text"
      ? edit.kind === "text" && one.path === edit.path && one.text === edit.text
      : edit.kind === "change" && one.op.id === edit.op.id,
  );
}

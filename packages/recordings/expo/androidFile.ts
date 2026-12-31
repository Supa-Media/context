import { Directory, File, Paths } from "expo-file-system";
import type { AudioSpool, ChunkPlacement } from "../spoolShared";

// Expo Audio Android creates this exact cache basename during prepare().
// Never restore a caller-supplied absolute path from a marker.
const name = /^recording-([a-f0-9-]{36})\.m4a$/;
const pending = /^(\d{1,6})_(\d{1,10})_(\d{1,14})_([a-f0-9-]{36})\.pending$/;
function audio(id: string) { return new File(Paths.cache, "Audio", "recording-" + id + ".m4a"); }

export function stage(dir: Directory, uri: string, placement: ChunkPlacement, live: Set<string>) {
  const id = name.exec(new File(uri).name)?.[1];
  if (!id || audio(id).uri !== uri) throw Error("Unexpected recorder file");
  const marker = new File(dir, `${placement.index}_${placement.offsetMs}_${Date.now()}_${id}.pending`);
  if (!pending.test(marker.name)) throw Error("Invalid recording position");
  marker.create();
  live.add(marker.uri);
  return {
    close() {
      live.delete(marker.uri);
      try { marker.delete(); } catch { /* Recovery checks the saved index. */ }
    },
    interrupted() { live.delete(marker.uri); },
  };
}

/** The recorder's file a marker stands for, by name. */
export function pendingFile(marker: File) {
  const id = pending.exec(marker.name)?.[4];
  return id && "recording-" + id + ".m4a";
}

export function pendingIndex(file: File) {
  const match = pending.exec(file.name);
  return match ? Number(match[1]) : undefined;
}

export function removePending(file: File) {
  const match = pending.exec(file.name);
  if (!match) return;
  const source = audio(match[4]!);
  if (source.exists) source.delete();
  file.delete();
}

export function recoverAndroid(dir: Directory, marker: File, account: string, spool: AudioSpool, epoch: number) {
  const match = pending.exec(marker.name);
  if (!match) return;
  const index = Number(match[1]);
  const source = audio(match[4]!);
  // API 24/25 implements move by copying and then unlinking. The final
  // name alone is not proof of a complete copy after a crash or ENOSPC.
  const copies = dir.list().filter((item): item is File => item instanceof File &&
    item.name.startsWith(index + "_") && item.name.endsWith(".m4a"));
  if (copies.length && !source.exists && copies.every(item => item.size > 0)) {
    marker.delete();
    return;
  }
  // Keep an unavailable or incomplete file visible for retry or explicit discard.
  if (!source.exists || !source.size) return;
  // While the original exists it is authoritative. A failed retry leaves
  // that original and its marker intact.
  for (const copy of copies) copy.delete();
  const durationMs = Math.max(1, Math.min(60000, (source.modificationTime ?? Date.now()) - Number(match[3])));
  const row = spool.keep({ meetingId: dir.name, index, offsetMs: Number(match[2]), account, durationMs },
    { kind: "file", uri: source.uri, mimeType: "audio/mp4" }, epoch);
  if (row) marker.delete();
}

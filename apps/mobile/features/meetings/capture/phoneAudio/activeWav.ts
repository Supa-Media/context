import { Directory, File } from "expo-file-system";
import { currentTypingEpoch } from "../../../offline/epoch";
import type { ActiveWav, AudioSpool, ChunkPlacement } from "../spoolShared";
import { alignToFrame, parseWavHeader, pcmBytesForMs, pcmDurationMs, wavFile, WAV_HEADER_SCAN_BYTES, WAV_MIME } from "@context/recordings/wav";
import { SEGMENT_MS } from "@context/recordings/chunks";
import { readRange } from "./recordingFiles";

const pattern = /^(\d+)_(\d+)_(\d+)_(local|cloud)\.active$/;
export function isCloudWav(name: string): boolean { return pattern.exec(name)?.[4] === "cloud"; }

function target(dir: Directory, index: number, offset: number, cursor: number, local: boolean) {
  return new File(dir, `${index}_${offset}_${cursor}_${local ? "local" : "cloud"}.active`);
}

// Rename only after the corresponding slice is on disk, before dispatch.
export function protect(dir: Directory, source: string, p: ChunkPlacement, live: Set<string>,
  link: (source: string, destination: string) => boolean): ActiveWav | null {
  const file = target(dir, p.index, p.offsetMs, 0, !!p.localOnly);
  if (!link(source, file.uri)) return null;
  live.add(file.uri);
  return {
    advance(index, offset, cursor) {
      const old = file.uri;
      try {
        file.move(target(dir, index, offset, cursor, !!p.localOnly));
        live.delete(old);
        live.add(file.uri);
      } catch { /* The previous cursor is still recoverable. */ }
    },
    close() {
      live.delete(file.uri);
      try { file.delete(); } catch { /* Already cleared at sign-out. */ }
      try { if (dir.list().every(item => item.name.endsWith(".account"))) dir.delete(); } catch { /* Gone. */ }
    },
  };
}

export function recover(dir: Directory, file: File, account: string, spool: AudioSpool): void {
  const match = pattern.exec(file.name);
  if (!match) return;
  const localOnly = match[4] === "local";
  const epoch = currentTypingEpoch();
  let index = Number(match[1]), offsetMs = Number(match[2]);
  const size = file.size;
  if (size === 0) { file.delete(); return; }
  if (!Number.isSafeInteger(size) || size < 0) throw Error("Recording size unavailable");
  const head = readRange(file, 0, Math.min(size, WAV_HEADER_SCAN_BYTES));
  const format = head && parseWavHeader(head);
  if (!format) throw Error("Recording header unavailable");
  let cursor = Number(match[3]) || format.dataOffset;
  const limit = pcmBytesForMs(localOnly ? 3000 : SEGMENT_MS, format);
  const existingSlices = new Map(spool.list().filter(row => row.meetingId === dir.name && row.account === account).map(row => [row.index, row]));
  while (alignToFrame(size - cursor, format) > 0) {
    // A crash can fall between the spool write and the cursor rename.
    const existing = existingSlices.get(index);
    if (existing) {
      const length = new File(existing.key).size - 44;
      if (length <= 0) throw Error("Incomplete recording slice");
      cursor += length;
      offsetMs += existing.durationMs;
    } else {
      const length = Math.min(limit, alignToFrame(size - cursor, format));
      const pcm = readRange(file, cursor, length);
      if (!pcm || pcm.length !== length) throw Error("Recording unavailable");
      const durationMs = pcmDurationMs(length, format);
      const kept = spool.keep({ meetingId: dir.name, account, index, offsetMs, durationMs, localOnly },
        { kind: "bytes", bytes: wavFile(pcm, format), mimeType: WAV_MIME }, epoch);
      if (!kept) throw Error("Recording storage unavailable");
      cursor += length;
      offsetMs += durationMs;
    }
    file.move(target(dir, ++index, offsetMs, cursor, localOnly));
  }
  file.delete();
}

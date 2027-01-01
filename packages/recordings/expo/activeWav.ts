import { Directory, File } from "expo-file-system";
import type { ActiveWav, AudioSpool, ChunkPlacement } from "../spoolShared";
import { alignToFrame, parseWavHeader, pcmBytesForMs, pcmDurationMs, wavFile, WAV_HEADER_SCAN_BYTES, WAV_MIME } from "../wav";
import { LONGEST_PIECE_MS, pieceBytes } from "../pauseCut";
import { readRange } from "./recordingFiles";

const PART = ".part";
const pattern = /^(\d+)_(\d+)_(\d+)_(local|cloud)\.active$/;
export function isCloudWav(name: string): boolean { return pattern.exec(name)?.[4] === "cloud"; }

function target(dir: Directory, index: number, offset: number, cursor: number, local: boolean) {
  return new File(dir, `${index}_${offset}_${cursor}_${local ? "local" : "cloud"}.active`);
}

function tidyFolder(dir: Directory | undefined) {
  try { if (dir?.list().every(item => item.name.endsWith(".account"))) dir.delete(); } catch { /* Gone. */ }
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
    interrupted() { live.delete(file.uri); },
    close() {
      live.delete(file.uri);
      try { file.delete(); } catch { /* Already cleared at sign-out. */ }
      tidyFolder(dir);
    },
  };
}

/**
 * The same protection for a build that has no `linkMeetingWav`: an app from before that module, which still gets this
 * code over the air. Nothing else survives a crash there, because the launch after it clears the cache.
 *
 * What is not in a piece yet is written out whole every couple of seconds, under the name recovery already reads. The
 * new copy is complete before the old one goes, and a saved piece takes its copy away before it is sent, so the same
 * words are never sent from a shorter copy.
 */
export function copied(home: () => Directory | null, p: ChunkPlacement, live: Set<string>): ActiveWav {
  let index = p.index, offset = p.offsetMs, file: File | undefined, first = true;
  let folder: Directory | undefined;
  function drop(old: File | undefined) {
    if (!old) return;
    live.delete(old.uri);
    try { old.delete(); } catch { /* Already cleared at sign-out. */ }
  }
  return {
    copy(wav) {
      // Asked each time: the folder goes whenever its last piece is sent, and may not come back after a sign-out.
      let dir: Directory | null = null;
      try { dir = home(); } catch { /* A full phone. The pieces already kept are still there. */ }
      if (!dir) return;
      folder = dir;
      // Both cursors mean the start of the samples, which makes two names for one place.
      const next = target(dir, index, offset, first ? 0 : 44, !!p.localOnly);
      const part = new File(dir, next.name + PART);
      try {
        part.create({ overwrite: true });
        part.write(wav);
        live.add(next.uri);
        part.move(next);
      } catch {
        live.delete(next.uri);
        try { part.delete(); } catch { /* Never made. */ }
        return;
      }
      const old = file;
      file = new File(next.uri);
      first = !first;
      drop(old);
    },
    advance(nextIndex, nextOffset) {
      index = nextIndex;
      offset = nextOffset;
      drop(file);
      file = undefined;
    },
    interrupted() { if (file) live.delete(file.uri); },
    close() {
      drop(file);
      file = undefined;
      tidyFolder(folder);
    },
  };
}

/** A copy the app stopped in the middle of writing. Writing one is a single step, so none is ever in use. */
export function halfCopied(name: string): boolean { return name.endsWith(".active" + PART); }

export function recover(dir: Directory, file: File, account: string, spool: AudioSpool, epoch: number): void {
  const match = pattern.exec(file.name);
  if (!match) return;
  const localOnly = match[4] === "local";
  let index = Number(match[1]), offsetMs = Number(match[2]);
  const size = file.size;
  if (!Number.isSafeInteger(size) || size <= 0) throw Error("Recording size unavailable");
  const head = readRange(file, 0, Math.min(size, WAV_HEADER_SCAN_BYTES));
  const format = head && parseWavHeader(head);
  if (!format) throw Error("Recording header unavailable");
  let cursor = Number(match[3]) || format.dataOffset;
  // Match live slicing even after a failed cursor rename and a committed receipt.
  const longest = pcmBytesForMs(LONGEST_PIECE_MS, format);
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
      const unread = Math.min(longest, alignToFrame(size - cursor, format));
      const heard = readRange(file, cursor, unread);
      if (!heard || heard.length !== unread) throw Error("Recording unavailable");
      const length = pieceBytes(heard, format, true);
      const pcm = heard.subarray(0, length);
      const durationMs = Math.max(1, pcmDurationMs(length, format));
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

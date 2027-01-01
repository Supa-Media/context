/**
 * The shapes and the change channel every spool shares.
 *
 * Its own file so that `spoolDevice.ts` — the `expo-file-system` half — and
 * `spool.ts` — the seam that chooses between it and a test's — can both import
 * them without importing each other. `spool.ts` carries the argument for why a
 * spool exists at all.
 */

/** A chunk on the device, waiting for its words. */
export interface SpooledChunk {
  localOnly?: boolean;
  browserFirst?: boolean;
  meetingId: string;
  /** Zero-based chunk number within the meeting. */
  index: number;
  /** `chunkIdFor(meetingId, index)` — what the transcriber is sent. */
  chunkId: string;
  offsetMs: number;
  durationMs: number;
  mimeType: string;
  /** Where the spool can find it again. Opaque to everybody else. */
  key: string;
  account: string | null;
}

/** What is being kept: bytes already in memory, or a finished file to move in. */
export type SpoolSource =
  | { kind: "bytes"; bytes: Uint8Array; mimeType: string }
  | { kind: "file"; uri: string; mimeType: string };

export interface ChunkPlacement {
  localOnly?: boolean;
  browserFirst?: boolean;
  meetingId: string;
  index: number;
  offsetMs: number;
  durationMs: number;
  /** The account that was signed in when the recording started. */
  account?: string | null;
}

export interface ActiveWav {
  interrupted?(): void;
  /** Only where the recorder's own file could not be protected: keep this WAV of what is not in a piece yet. */
  copy?(wav: Uint8Array): void;
  advance(index: number, offsetMs: number, cursor: number): void;
  close(): void;
}

export interface AudioSpool {
  interruptedWavs?(): string[];
  protectAndroid?(source: string, placement: ChunkPlacement, epoch: number): { close(): void; interrupted(): void };
  protectWav?(source: string, placement: ChunkPlacement, epoch: number): ActiveWav | null;
  /** Browser storage has asynchronous commits and a key-only startup scan. */
  restore?(elsewhere?: ReadonlySet<string>, eligible?: (track: string) => boolean): Promise<void>;
  /** A signed-in browser's provisional 100 ms mono PCM, hidden from live drains. */
  checkpoint?(placement: ChunkPlacement, part: number, pcm: Uint8Array, epoch: number): Promise<boolean>;
  written?(chunk: SpooledChunk): Promise<boolean>;
  /**
   * Keep a chunk. `null` when it could not be kept — the disk refused, the
   * meeting id is not one, or the session this recording belongs to ended
   * before or during the write. A `null` means nothing is on the device.
   */
  keep(placement: ChunkPlacement, source: SpoolSource, epoch: number): SpooledChunk | null;
  /** Every chunk held, by meeting and then by index. */
  list(): SpooledChunk[];
  /** The chunk's audio, base64 — for the one request that carries it. */
  read(chunk: SpooledChunk): Promise<string>;
  /** The transcriber answered and the words reached the meeting: let it go. */
  confirm(chunk: SpooledChunk): void | Promise<void>;
  /** The person discarded the meeting. */
  forgetMeeting(meetingId: string): void | Promise<void>;
  /** One account was closed into another: its recordings are the second's now. */
  moveAccount(from: string, into: string): void | Promise<void>;
  /** Sign-out. Answers how many chunks were still there afterwards. */
  forgetAll(account: string | null, cloudOnly?: boolean): { left: number } | Promise<{ left: number }>;
}

/* ----------------------------- change events ----------------------------- */

const listeners = new Set<() => void>();
let announced = false;

/**
 * Something was kept, confirmed, forgotten, or handed back unsent.
 *
 * Announced on the next microtask and coalesced, not called inline, and the
 * delay is load-bearing: `keep` announces from inside the recorder's tick, one
 * line before the recorder claims the chunk it just kept and sends it. A
 * listener that drained synchronously would claim that chunk first and take
 * the live send away from the recorder — every chunk of every meeting would go
 * out one at a time through the drain, behind the words on the screen.
 */
export function spoolChanged(): void {
  if (announced) return;
  announced = true;
  queueMicrotask(() => {
    announced = false;
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // One screen's bug is not a reason to stop telling the others.
      }
    }
  });
}

export function onSpoolChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The order a meeting's audio is sent in, and the order the transcript reads. */
export function byMeetingThenIndex(a: SpooledChunk, b: SpooledChunk): number {
  if (a.meetingId !== b.meetingId) return a.meetingId < b.meetingId ? -1 : 1;
  return a.index - b.index;
}

export interface SpoolScope {
  currentAccount(): string | null;
  currentTypingEpoch(): number;
  homeOf(id: string | null): string | null;
  isMeetingId(id: string): boolean;
}

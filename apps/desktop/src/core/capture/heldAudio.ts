/**
 * Audio kept on this machine until its words are written down.
 *
 * The desktop's half of the rule the phone has kept since 2026-09-18: a piece
 * recorded with no connection is held, never dropped
 * (`docs/decisions/meetings/capture-plumbing.md`). Every piece is stored before
 * it is sent. It leaves when its words are in the outbox, when the gateway goes
 * on saying transcription is off for this account, or when this machine is
 * disconnected. A piece refused for itself is set aside: kept, not retried, and
 * no longer holding the note back.
 *
 * Pure: the files are `main/audioStore.ts`'s and the request is
 * `main/transcribe.ts`'s.
 */

import { chunkIdFor } from "@context/meetings/chunks";
import type { TranscriptSegment } from "../contract.ts";
import { NOT_YET_GRACE_MS, TranscribeRefused, segmentsFor } from "./gatewayTranscriber.ts";
import type { SendChunk, TranscribeRequest } from "./gatewayTranscriber.ts";

/** One stored piece. Everything here is in its file name; the audio is not. */
export interface HeldPiece {
  sessionId: string;
  channel: "mic" | "system";
  index: number;
  atMs: number;
  durationMs: number;
}

/** What a piece's file holds, encrypted. */
export interface HeldBody {
  audioBase64: string;
  mimeType: string;
  /** The `@name` the meeting is addressed to, or `null` for this machine's own. */
  context: string | null;
}

export interface AudioStore {
  /** `false` when nothing was stored: no keychain, a full disk, an unusable id. */
  keep(piece: HeldPiece, body: HeldBody): boolean;
  /** Pieces still waiting, in the order they were recorded. Not the ones set aside. */
  waiting(): HeldPiece[];
  read(piece: HeldPiece): HeldBody | null;
  remove(piece: HeldPiece): void;
  setAside(piece: HeldPiece): void;
  forgetMeeting(sessionId: string): void;
  forgetAll(): void;
}

export interface HeldAudioDeps {
  store: AudioStore;
  send: SendChunk;
  /** Put words in the outbox. Resolves once the outbox is on disk. */
  deliver: (piece: HeldPiece, segments: TranscriptSegment[], context: string | null) => Promise<void>;
  /** Whether the gateway may not know the meeting yet: its `session` write is still queued. */
  sessionQueued: (sessionId: string) => boolean;
  /** Where the meeting is addressed, as its writes last said. */
  contextOf: (sessionId: string) => string | null;
  /** A meeting that was waiting for its audio no longer is. */
  onSettled: (sessionId: string) => void;
  now?: () => number;
}

/** How long the gateway must go on saying transcription is off before stored audio is deleted. */
export const ACCOUNT_GRACE_MS = 10 * 60_000;

export function chunkIdOf(piece: Pick<HeldPiece, "sessionId" | "channel" | "index">): string {
  return chunkIdFor(`${piece.sessionId}-${piece.channel}`, piece.index);
}

export class HeldAudio {
  #deps: HeldAudioDeps;
  /** Pieces a request is out for, so the recorder and the sender never both send one. */
  #sending = new Set<string>();
  /** When a meeting's unbroken run of refusals began. Any success ends it. */
  #refusedSince = new Map<string, number>();
  /** Pieces whose words went to the outbox without passing the recorder, by meeting. */
  #late = new Map<string, number>();
  #running: Promise<void> | null = null;

  constructor(deps: HeldAudioDeps) {
    this.#deps = deps;
  }

  /** Store a piece the recorder is about to send, and claim it. */
  keep(piece: HeldPiece, audio: Pick<HeldBody, "audioBase64" | "mimeType">): boolean {
    const kept = this.#deps.store.keep(piece, { ...audio, context: this.#deps.contextOf(piece.sessionId) });
    if (kept) this.#sending.add(chunkIdOf(piece));
    return kept;
  }

  /** The recorder is not sending this one now. It waits for `send`. */
  release(piece: HeldPiece): void {
    this.#sending.delete(chunkIdOf(piece));
  }

  waitingFor(sessionId: string): number {
    return this.#deps.store.waiting().filter((piece) => piece.sessionId === sessionId).length;
  }

  /**
   * Pieces the page never saw words for: waiting, or sent after the fact. A
   * meeting with any is not empty, whatever its transcript on screen says.
   */
  unseenBy(sessionId: string): number {
    return this.waitingFor(sessionId) + (this.#late.get(sessionId) ?? 0);
  }

  /** The words are here. The audio goes only after they are in the outbox. */
  async settle(piece: HeldPiece, segments: TranscriptSegment[], context: string | null): Promise<void> {
    if (segments.length > 0) await this.#deps.deliver(piece, segments, context);
    this.#refusedSince.delete(piece.sessionId);
    this.#deps.store.remove(piece);
    this.release(piece);
    this.#announce(piece.sessionId);
  }

  /** What a refusal means for the piece. Answers whether to go on with the next one. */
  refuse(piece: HeldPiece, error: unknown): "stop" | "next" {
    this.release(piece);
    if (!(error instanceof TranscribeRefused)) return "stop";
    if (error.notYet && this.#deps.sessionQueued(piece.sessionId)) return "next";
    if (error.about === "piece") {
      this.#deps.store.setAside(piece);
    } else if (error.notYet || error.about === "account") {
      // One answer is not the end: the row may be landing, and the gateway also says
      // `account` when it could not ask. Only an unbroken run of them is believed.
      const now = (this.#deps.now ?? Date.now)();
      const since = this.#refusedSince.get(piece.sessionId) ?? now;
      this.#refusedSince.set(piece.sessionId, since);
      if (now - since < (error.notYet ? NOT_YET_GRACE_MS : ACCOUNT_GRACE_MS)) return "next";
      if (error.notYet) {
        for (const one of this.#deps.store.waiting()) {
          if (one.sessionId === piece.sessionId) this.#deps.store.setAside(one);
        }
      } else {
        // The person said no to cloud transcription, so nothing will ever read it.
        this.#deps.store.forgetMeeting(piece.sessionId);
      }
    } else {
      return "stop";
    }
    this.#announce(piece.sessionId);
    return "next";
  }

  /** Send what waits, one at a time. One pass runs at once; a failure to reach the gateway ends it. */
  sendWaiting(): Promise<void> {
    this.#running ??= this.#pass().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  /** This machine was disconnected. */
  forgetAll(): void {
    this.#deps.store.forgetAll();
    this.#refusedSince.clear();
  }

  async #pass(): Promise<void> {
    const skipped = new Set<string>();
    for (const piece of this.#deps.store.waiting()) {
      const id = chunkIdOf(piece);
      if (this.#sending.has(id) || skipped.has(piece.sessionId)) continue;
      if (this.#deps.sessionQueued(piece.sessionId)) continue;
      const body = this.#deps.store.read(piece);
      if (body === null) {
        // Sent or forgotten since the list was read, or a key that no longer opens it.
        this.#deps.store.setAside(piece);
        this.#announce(piece.sessionId);
        continue;
      }
      this.#sending.add(id);
      const context = this.#deps.contextOf(piece.sessionId) ?? body.context;
      const request: TranscribeRequest = {
        sessionId: piece.sessionId,
        audioBase64: body.audioBase64,
        mimeType: body.mimeType,
        chunkId: id,
        offsetMs: piece.atMs,
        durationMs: piece.durationMs,
        context,
      };
      try {
        const answer = await this.#deps.send(request);
        const segments = segmentsFor(id, piece.channel, answer);
        if (segments.length > 0) this.#late.set(piece.sessionId, (this.#late.get(piece.sessionId) ?? 0) + 1);
        await this.settle(piece, segments, context);
      } catch (error) {
        if (this.refuse(piece, error) === "stop") return;
        if (error instanceof TranscribeRefused && error.about !== "piece") skipped.add(piece.sessionId);
      }
    }
  }

  #announce(sessionId: string): void {
    if (this.waitingFor(sessionId) === 0) this.#deps.onSettled(sessionId);
  }
}

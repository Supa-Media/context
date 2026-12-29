export * from "./chunks.js"
export * from "./recorder.js"
/**
 * Context recording SDK v1.
 * The host supplies account and workspace scope. The calling app owns the
 * association with a note, project, interview, or other record.
 * Times are milliseconds on the recording timeline, excluding pauses.
 */
export type Source = "microphone" | "system" | "mixed"
export type CloudPolicy =
  | { mode: "local-only" }
  | { mode: "local-first"; consentId: string } // recheck at each upload

export interface Recording {
  id: string
  workspaceId: string
  ownerId: string
  startedAt: string // ISO 8601
  durationMs: number
  sources: readonly Source[]
  locale: string // BCP 47
  capture: "recording" | "paused" | "stopped" | "interrupted"
  transcription: "off" | "pending" | "running" | "complete" | "blocked"
  policy: CloudPolicy | { mode: "off" }
  retention: "until-transcribed" | "keep-on-device"
}

/** Private device journal. Never sync audio handles or expose filesystem paths. */
export interface AudioChunk {
  id: string // deterministic from recordingId, source, sequence
  recordingId: string
  source: Source
  sequence: number
  startMs: number
  endMs: number
  localHandle: string
  mimeType: string
  state: "open" | "queued" | "transcribing" | "committed"
  // Capture-time permission is an upper bound, even after settings change.
  policy: CloudPolicy | { mode: "off" }
}

/** Durable text. A retry replaces the entire segment set for one chunk. */
export interface TranscriptSegment {
  id: string // deterministic from chunkId and ordinal
  recordingId: string
  chunkId: string
  source: Source
  startMs: number
  endMs: number
  text: string
  speaker?: string
  confidence?: number
  engine: "device" | "cloud"
}

/** Transient UI updates. Partial text never acknowledges a chunk. */
export type RecordingEvent =
  | { type: "state"; recording: Recording }
  | { type: "partial"; recordingId: string; source: Source; text: string }
  | { type: "saved"; recordingId: string; chunkId: string; segments: readonly TranscriptSegment[] }
  | { type: "warning"; recordingId: string; reason: "storage" | "permission" | "model" | "input-lost" }

/** The host atomically persists final text and a receipt before resolving.
 * An empty final set is valid for confirmed silence. Errors leave audio queued.
 * Replaying the same chunk ID returns the same receipt, even after a restart.
 */
export interface TranscriptStore {
  commit(input: {
    recordingId: string
    chunkId: string
    endMs?: number
    segments: readonly TranscriptSegment[]
  }): Promise<{ chunkId: string; revision: string }>
}

export interface RecordingSession {
  readonly id: string
  subscribe(listener: (event: RecordingEvent) => void): () => void
  pause(): Promise<void>
  resume(): Promise<void>
  drain(): Promise<void>
  shareSystemAudio(): Promise<boolean>
  stop(): Promise<Recording> // flush local audio without waiting for inference
  discard(): Promise<void> // explicit cancellation and cleanup
}

export interface RecordingOptions {
    sources: readonly Source[]
    locale: string
    transcription: { mode: "off" } | CloudPolicy
    retention?: Recording["retention"] // voice-only recordings must be kept
}
export interface RecordingSDK {
  prepare(locale: string): Promise<"ready" | "pending" | "unsupported">
  start(options: RecordingOptions): Promise<RecordingSession>
  recover(): Promise<readonly Recording[]> // resume pending work, never reopen a mic
}

export type SavedAudio = Pick<AudioChunk, "source" | "sequence" | "startMs" | "endMs" | "mimeType" | "localHandle"> & { policy?: CloudPolicy }
export type RecognizedText = Pick<TranscriptSegment, "text"> & { ordinal?: number } &
  Partial<Pick<TranscriptSegment, "startMs" | "endMs" | "speaker" | "confidence">>
export interface CaptureSink {
  /** Send only sealed, journaled chunks. Capture must continue without awaiting inference. */
  chunk(input: SavedAudio): Promise<void>
  partial(source: Source, text: string): void
  warning(reason: Extract<RecordingEvent, { type: "warning" }>["reason"]): void
}
export interface RecordingHost extends TranscriptStore {
  readonly ownerId: string
  readonly workspaceId: string
  newId(): string
  isCurrent(): boolean
  prepare: RecordingSDK["prepare"]
  /** Persist configuration before capture. Stop flushes and publishes the final chunk. */
  open(recording: Recording, sink: CaptureSink): Promise<{
    pause(): Promise<void>
    resume(): Promise<void>
    stop(): Promise<void>
    shareSystemAudio?(): Promise<boolean>
    discard(): Promise<void>
  }>
  pending(): Promise<readonly { recording: Recording; incomplete?: boolean; chunks: readonly SavedAudio[] }[]>
  local(chunk: AudioChunk, recording: Recording): Promise<readonly RecognizedText[]>
  canUpload?(consentId: string, recording: Recording): boolean
  beforeUpload?(recording: Recording): Promise<void>
  cloud?(chunk: AudioChunk, recording: Recording): Promise<readonly RecognizedText[]>
  settled?(chunk: AudioChunk): void
  /** Retire the queue entry, keeping the audio file only for keep-on-device. */
  confirm(chunk: AudioChunk, retention: Recording["retention"]): Promise<void>
}
export function validateRecording(recording: Recording): Recording
export function createRecordingSDK(host: RecordingHost): RecordingSDK
export function deliverChunk<T>(steps: {
  current(): boolean
  recognize(): Promise<T>
  commit(result: T): Promise<boolean>
  confirm(): void | Promise<void>
}): Promise<boolean>
export function localFirst<T>(engines: {
  local(): Promise<T>
  allowed(): boolean
  beforeUpload?(): Promise<void> | undefined
  cloud?(): Promise<T>
}): Promise<T>
export function createChunkClaims(): {
  claim(key: string): boolean
  has(key: string): boolean
  release(key: string): void
  clear(): void
}

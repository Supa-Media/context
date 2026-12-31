import type { AudioChunk, Recording, RecordingHost, RecognizedText, SavedAudio, Source, TranscriptSegment } from "./index.js";
import type { AudioSpool, SpooledChunk } from "./spoolShared";

export interface RecordingScope {
  /** Optional integration for a document that already has a durable audio queue. */
  attachment?: {
    id(): string;
    bindLocalQueue?(key: string): Promise<void>;
    spool: AudioSpool;
    epoch: number;
    claim(row: SpooledChunk): boolean;
    release(row: SpooledChunk): void;
    commit: RecordingHost["commit"];
  };
  /** Ephemeral 0…1 levels. null means the input is unavailable. */
  onIntensity?(sample: { mic: number | null; system: number | null; atMs: number }): void;
  onLevel?(micDb: number | null, systemDb: number | null, atMs: number): void;
  onInput?(issue: "background" | "shared" | "unshared" | "interrupted" | "back", message?: string): void;
  ownerId: string;
  workspaceId: string;
  /** Invalidated permanently when this sign-in or workspace ends. */
  isCurrent(): boolean;
  canUpload?: RecordingHost["canUpload"];
  beforeUpload?: RecordingHost["beforeUpload"];
  cloud?(audioBase64: string, chunk: AudioChunk, recording: Recording): Promise<readonly RecognizedText[]>;
}

export interface Documents {
  keys(): Promise<string[]>;
  get(key: string): Promise<string | undefined>;
  put(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export function scopeKey(scope: RecordingScope) {
  return JSON.stringify([scope.ownerId, scope.workspaceId]);
}

export function trackId(id: string, source: Source) { return id + "_" + source; }
export const validTrack = (id: string) => /^[a-f0-9-]{36}_(microphone|system|mixed)$/.test(id);
export function saved(row: SpooledChunk, source = row.meetingId.split("_")[1] as Source): SavedAudio {
  return { source, sequence: row.index, startMs: row.offsetMs, endMs: row.offsetMs + row.durationMs,
    localHandle: row.meetingId + "-" + row.index, mimeType: row.mimeType,
    ...(row.localOnly ? { policy: { mode: "local-only" as const } } : {}) };
}

export function deviceStorage(scope: RecordingScope, spool: AudioSpool, docs: Documents) {
  const { ownerId, workspaceId } = scope;
  const current = () => scope.isCurrent() && ownerId === scope.ownerId && workspaceId === scope.workspaceId;
  function check() { if (!current()) throw Error("Recording scope changed"); }
  const attachment = scope.attachment;
  const claimed = new Map<string, SpooledChunk>();
  const live = new Set<string>();
  const removed = new Set<string>();
  const receipt = (chunkId: string) => "text-" + chunkId;
  const rows = (id: string) => spool.list().filter(row =>
    attachment ? row.meetingId === id && row.account === ownerId : row.meetingId.startsWith(id + "_"));
  async function readBase64(chunk: Pick<AudioChunk, "recordingId" | "source" | "sequence">) {
    check();
    const row = rows(chunk.recordingId).find(r =>
      (attachment || r.meetingId === trackId(chunk.recordingId, chunk.source)) && r.index === chunk.sequence);
    if (!row) throw Error("Recording audio unavailable");
    const data = await spool.read(row);
    check();
    return data;
  }
  async function readReceipt(key: string) {
    const raw = await docs.get(key);
    if (!raw) throw Error("Missing transcript receipt");
    const value = JSON.parse(raw);
    const segments: TranscriptSegment[] = Array.isArray(value) ? value : value?.segments;
    if (!Array.isArray(segments)) throw Error("Invalid transcript receipt");
    const endMs = segments.reduce((end, row) => Number.isFinite(row.endMs) ? Math.max(end, row.endMs) : end,
      Number.isFinite(value.endMs) ? Number(value.endMs) : 0);
    return { segments, endMs };
  }
  async function transcript(id: string): Promise<TranscriptSegment[]> {
    check();
    const result: TranscriptSegment[] = [];
    for (const key of await docs.keys()) {
      if (!key.startsWith("text-" + id + "-") || key.endsWith(".part")) continue;
      result.push(...(await readReceipt(key)).segments);
    }
    check();
    return result.sort((a, b) => a.startMs - b.startMs);
  }
  return {
    ownerId, workspaceId, isCurrent: current, readBase64, transcript,
    track: (id: string, source: Source) => attachment ? id : trackId(id, source),
    claim(row: SpooledChunk) {
      check();
      if (!attachment) return;
      if (!attachment.claim(row)) throw Error("Chunk already in progress");
      claimed.set(saved(row).localHandle, row);
    },
    settled(chunk: Pick<AudioChunk, "localHandle">) {
      const row = claimed.get(chunk.localHandle);
      if (row) attachment?.release(row);
      claimed.delete(chunk.localHandle);
    },
    canUpload: scope.canUpload?.bind(scope), beforeUpload: scope.beforeUpload?.bind(scope),
    cloud: scope.cloud && (async (chunk: AudioChunk, recording: Recording) => {
      const audio = await readBase64(chunk);
      if (chunk.policy.mode !== "local-first" || !scope.canUpload?.(chunk.policy.consentId, recording)) {
        throw Error("Upload permission changed");
      }
      return scope.cloud!(audio, chunk, recording);
    }),
    async begin(recording: Recording) {
      check();
      if (attachment) return;
      await docs.put(recording.id, JSON.stringify(recording));
      live.add(recording.id);
    },
    async finish(recording: Recording) {
      live.delete(recording.id);
      check();
      if (attachment) return;
      await docs.put("stop-" + recording.id, JSON.stringify(recording));
    },
    interrupted(id: string) { live.delete(id); },
    async commit({ recordingId, chunkId, segments, endMs }: Parameters<RecordingHost["commit"]>[0]) {
      check();
      if (removed.has(recordingId)) throw Error("Discarded");
      if (attachment) return attachment.commit({ recordingId, chunkId, segments });
      // Keep v1 text receipts iterable for older readers. A duration key
      // records captured time only. It can never confirm or retire a slice.
      // Write here so failures are isolated by the per-chunk delivery path.
      const span = endMs === undefined ? null : "span-" + recordingId + "-" + Math.round(endMs);
      if (span) await docs.put(span, "1");
      if (!removed.has(recordingId)) {
        check();
        await docs.put(receipt(chunkId), JSON.stringify(segments));
      }
      if (removed.has(recordingId)) {
        if (span) await docs.remove(span);
        await docs.remove(receipt(chunkId));
        throw Error("Discarded");
      }
      check();
      return { chunkId, revision: chunkId };
    },
    async confirm(chunk: AudioChunk, retention: Recording["retention"]) {
      check();
      if (retention === "keep-on-device") return;
      const row = rows(chunk.recordingId).find(r => saved(r).localHandle === chunk.localHandle);
      if (row) await spool.confirm(row);
    },
    async pending(elsewhere: ReadonlySet<string> = new Set(), candidates?: ReadonlySet<string>) {
      check();
      if (attachment) return [];
      const skip = new Set([...live, ...elsewhere].flatMap(id => ["microphone", "system", "mixed"]
        .map(source => trackId(id, source as Source))));
      await spool.restore?.(skip, candidates && (track => candidates.has(track.split("_")[0]!)));
      const interrupted = new Set(spool.interruptedWavs?.() ?? []);
      const keys = new Set(await docs.keys());
      const pending = [];
      for (const id of keys) {
        if (candidates && !candidates.has(id)) continue;
        if (!/^[a-f0-9-]{36}$/.test(id) || live.has(id) || elsewhere.has(id) || removed.has(id)) continue;
        const json = await docs.get("stop-" + id) ?? await docs.get(id);
        if (!json) continue;
        const recording: Recording = JSON.parse(json);
        if (recording.id !== id || recording.ownerId !== ownerId || recording.workspaceId !== workspaceId) continue;
        const chunks = [];
        let incomplete = recording.sources.some(source => interrupted.has(trackId(id, source)));
        let durationMs = recording.durationMs;
        if (incomplete) for (const key of keys) {
          if (key.startsWith("text-" + id + "-") && !key.endsWith(".part")) {
            try { durationMs = Math.max(durationMs, (await readReceipt(key)).endMs); }
            catch { /* Keep this recording blocked without preventing other recovery. */ }
          }
          const prefix = "span-" + id + "-";
          if (key.startsWith(prefix) && /^\d{1,14}$/.test(key.slice(prefix.length))) {
            durationMs = Math.max(durationMs, Number(key.slice(prefix.length)));
          }
        }
        for (const row of rows(id)) {
          check();
          const chunk = saved(row);
          durationMs = Math.max(durationMs, chunk.endMs);
          const key = receipt(id + "-" + chunk.source + "-" + chunk.sequence);
          if (keys.has(key)) {
            try { await readReceipt(key); }
            catch { incomplete = true; continue; }
            check();
            if (recording.retention === "until-transcribed") await spool.confirm(row);
          } else chunks.push(chunk);
        }
        if (chunks.length || incomplete) pending.push({ recording: { ...recording, durationMs }, chunks, ...(incomplete && { incomplete }) });
      }
      check();
      return pending;
    },
    async discard(recording: Recording) {
      check();
      const id = recording.id;
      if (attachment) return spool.forgetMeeting(id);
      removed.add(id);
      live.delete(id);
      for (const source of recording.sources) await spool.forgetMeeting(trackId(id, source));
      for (const key of await docs.keys()) {
        if (key === id || key === id + ".part" || key === "stop-" + id || key === "stop-" + id + ".part" || key.startsWith("span-" + id + "-") || key.startsWith("text-" + id + "-")) await docs.remove(key);
      }
    },
  };
}

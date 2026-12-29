import type { AudioChunk, Recording, RecordingHost, RecognizedText, SavedAudio, Source, TranscriptSegment } from "./index.js";
import type { AudioSpool, SpooledChunk } from "./spoolShared";

export interface RecordingScope {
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
export function saved(row: SpooledChunk): SavedAudio {
  const source = row.meetingId.split("_")[1] as Source;
  return { source, sequence: row.index, startMs: row.offsetMs, endMs: row.offsetMs + row.durationMs,
    localHandle: row.meetingId + "-" + row.index, mimeType: row.mimeType,
    ...(row.localOnly ? { policy: { mode: "local-only" as const } } : {}) };
}

export function deviceStorage(scope: RecordingScope, spool: AudioSpool, docs: Documents) {
  const { ownerId, workspaceId } = scope;
  const current = () => scope.isCurrent() && ownerId === scope.ownerId && workspaceId === scope.workspaceId;
  function check() { if (!current()) throw Error("Recording scope changed"); }
  const live = new Set<string>();
  const removed = new Set<string>();
  const receipt = (chunkId: string) => "text-" + chunkId;
  const rows = (id: string) => spool.list().filter(row => row.meetingId.startsWith(id + "_"));
  async function readBase64(chunk: Pick<AudioChunk, "recordingId" | "source" | "sequence">) {
    check();
    const row = rows(chunk.recordingId).find(r =>
      r.meetingId === trackId(chunk.recordingId, chunk.source) && r.index === chunk.sequence);
    if (!row) throw Error("Recording audio unavailable");
    const data = await spool.read(row);
    check();
    return data;
  }
  async function transcript(id: string): Promise<TranscriptSegment[]> {
    check();
    const result: TranscriptSegment[] = [];
    for (const key of await docs.keys()) {
      if (!key.startsWith("text-" + id + "-") || key.endsWith(".part")) continue;
      const data = await docs.get(key);
      if (data) result.push(...JSON.parse(data));
    }
    check();
    return result.sort((a, b) => a.startMs - b.startMs);
  }
  return {
    ownerId, workspaceId, isCurrent: current, readBase64, transcript,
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
      await docs.put(recording.id, JSON.stringify(recording));
      live.add(recording.id);
    },
    async finish(recording: Recording) {
      live.delete(recording.id);
      check();
      await docs.put("stop-" + recording.id, JSON.stringify(recording));
    },
    interrupted(id: string) { live.delete(id); },
    async commit({ recordingId, chunkId, segments }: Parameters<RecordingHost["commit"]>[0]) {
      check();
      if (removed.has(recordingId)) throw Error("Discarded");
      await docs.put(receipt(chunkId), JSON.stringify(segments));
      if (removed.has(recordingId)) await docs.remove(receipt(chunkId));
      check();
      return { chunkId, revision: chunkId };
    },
    async confirm(chunk: AudioChunk, retention: Recording["retention"]) {
      check();
      if (retention === "keep-on-device") return;
      const row = rows(chunk.recordingId).find(r => saved(r).localHandle === chunk.localHandle);
      if (row) await spool.confirm(row);
    },
    async pending(elsewhere: ReadonlySet<string> = new Set()) {
      check();
      const skip = new Set([...live, ...elsewhere].flatMap(id => ["microphone", "system", "mixed"]
        .map(source => trackId(id, source as Source))));
      await spool.restore?.(skip);
      const keys = new Set(await docs.keys());
      const pending = [];
      for (const id of keys) {
        if (!/^[a-f0-9-]{36}$/.test(id) || live.has(id) || elsewhere.has(id) || removed.has(id)) continue;
        const json = await docs.get("stop-" + id) ?? await docs.get(id);
        if (!json) continue;
        const recording: Recording = JSON.parse(json);
        if (recording.id !== id || recording.ownerId !== ownerId || recording.workspaceId !== workspaceId) continue;
        const chunks = [];
        for (const row of rows(id)) {
          check();
          const chunk = saved(row);
          if (keys.has(receipt(id + "-" + chunk.source + "-" + chunk.sequence))) {
            if (recording.retention === "until-transcribed") await spool.confirm(row);
          } else chunks.push(chunk);
        }
        if (chunks.length) pending.push({ recording, chunks });
      }
      check();
      return pending;
    },
    async discard(recording: Recording) {
      check();
      const id = recording.id;
      removed.add(id);
      live.delete(id);
      for (const source of recording.sources) await spool.forgetMeeting(trackId(id, source));
      for (const key of await docs.keys()) {
        if (key === id || key === "stop-" + id || key.startsWith("text-" + id + "-")) await docs.remove(key);
      }
    },
  };
}

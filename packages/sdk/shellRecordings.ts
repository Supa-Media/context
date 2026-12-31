import type { DesktopBridge, DesktopCapabilities, TranscriptSegment as NativeSegment } from "@context/desktop-bridge";
import { validateRecording, type Recording, type RecordingEvent, type RecordingSession, type TranscriptSegment } from "@context/recordings";
import { scopeKey } from "@context/recordings/storage";
import { createBrowserStorage, indexedDocuments } from "@context/recordings/browser";
import type { Recordings, RecordingScope } from "./recordings";

// The shell owns permission prompts, native audio, transcription and the
// encrypted queue. Only text crosses this boundary. A standalone recording
// has a separate namespace and can never be filed as a meeting.
export function shellRecordings(scope: RecordingScope, bridge: DesktopBridge, caps: DesktopCapabilities): Recordings {
  const storage = createBrowserStorage(scope);
  const local = caps.localSpeech === true;
  let active: object | undefined;
  const queue = !scope.attachment ? bridge.recordingQueue?.bind(bridge) : undefined;
  const documents = indexedDocuments("context.recordings.v1." + scopeKey(scope) + ".desktop");
  async function save(id: string, row: NativeSegment, native = id) {
    if (!row.id.startsWith(id + "-") || !scope.isCurrent()) throw Error("Recording changed");
    const chunkId = row.id.replace(/-s\d+$/, "");
    const segment: TranscriptSegment = {
      id: row.id, chunkId, recordingId: id,
      source: row.channel === "system" ? "system" : "microphone",
      text: row.text, startMs: row.startMs, endMs: row.endMs, engine: local ? "device" : "cloud",
      ...(row.speaker != null && { speaker: row.speaker }),
      ...(row.confidence != null && { confidence: row.confidence }),
    };
    const segments = row.text.trim() ? [segment] : [];
    // Only the local decoder emits a single row per clip. Cloud clips
    // are queued atomically by the host before the first event arrives.
    // A renderer receipt for one row must never acknowledge the whole clip.
    const receipt = await storage.commit({ recordingId: id, chunkId: row.id, segments });
    if (receipt?.chunkId !== row.id || typeof receipt.revision !== "string" || !receipt.revision.trim()) {
      throw Error("Missing transcript receipt");
    }
    if (!scope.isCurrent()) throw Error("Recording changed");
    if (local && row.id === chunkId + "-s000") {
      await bridge.recordingQueue?.(native, "confirm", native + chunkId.slice(id.length));
    }
    return { chunkId, segments };
  }
  let recovering: Promise<Recording[]> | undefined;
  async function replay() {
    const result: Recording[] = [];
    if (!queue || !local || !scope.isCurrent() || active) return result;
    for (const id of await documents.keys()) {
      if (!scope.isCurrent()) return [];
      if (active || !/^rec_[a-f0-9]{32}$/.test(id)) continue;
      const raw = await documents.get(id);
      if (!raw) continue;
      const recording = validateRecording(JSON.parse(raw));
      if (recording.id !== id || recording.workspaceId !== scope.workspaceId || recording.ownerId !== scope.ownerId) continue;
      let durationMs = recording.durationMs;
      let blocked = false;
      try {
        while (scope.isCurrent()) {
          const row = await queue(id, "next");
          if (!row) { await documents.remove(id); break; }
          await save(id, row);
          durationMs = Math.max(durationMs, row.endMs);
        }
      } catch { blocked = true; }
      result.push({ ...recording, durationMs, capture: recording.capture === "stopped" ? "stopped" : "interrupted",
        transcription: blocked ? "blocked" : "complete" });
    }
    return scope.isCurrent() ? result : [];
  }
  return {
    capabilities: {
      microphone: caps.mic, systemAudio: caps.systemAudio, systemAudioNeedsPicker: false,
      localSpeech: local, retainAudio: false,
    },
    prepare: async () => local ? "ready" : "unsupported",
    transcript: storage.transcript,
    async readBase64() { throw Error("Audio is private to the desktop recorder"); },
    recover() {
      return recovering ??= replay().finally(() => { recovering = undefined; });
    },
    async start(options) {
      if (active || !scope.isCurrent()) throw Error("Recording unavailable");
      if (options.transcription.mode === "off" || options.retention === "keep-on-device") {
        throw Error("This desktop host only supports transcribed recordings");
      }
      const mic = options.sources.includes("microphone") || options.sources.includes("mixed");
      const system = options.sources.includes("system") || options.sources.includes("mixed");
      if ((mic && !caps.mic) || (system && !caps.systemAudio)) throw Error("Requested input unavailable");
      const id = scope.attachment?.id() ?? "rec_" + Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
      let recording: Recording = validateRecording({
        id, ownerId: scope.ownerId, workspaceId: scope.workspaceId, durationMs: 0,
        startedAt: new Date().toISOString(), sources: options.sources, locale: options.locale,
        policy: options.transcription, retention: "until-transcribed", capture: "recording", transcription: "running",
      });
      if (!local && (!scope.attachment || recording.policy.mode !== "local-first" ||
        !scope.canUpload?.(recording.policy.consentId, recording))) throw Error("Local speech unavailable on this desktop");
      // Meeting IDs can be shared. Only the original local journal gets the
      // random queue handle, written durably before the microphone opens.
      const bind = local && bridge.recordingQueue && scope.attachment?.bindLocalQueue;
      const native = bind ? "rec_" + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("") : id;
      const token = active = {};
      const valid = () => active === token && scope.isCurrent();
      let closing = false, failed = false, discarded = false;
      const listeners = new Set<(event: RecordingEvent) => void>();
      const backlog: RecordingEvent[] = [];
      const off: (() => void)[] = [];
      function emit(event: RecordingEvent) {
        if (!scope.isCurrent() || discarded) return;
        if (!listeners.size) backlog.push(event);
        for (const listener of listeners) {
          try { listener(event); } catch { /* A view cannot interrupt delivery. */ }
        }
      }
      const state = (changes: Partial<Recording>) => {
        recording = { ...recording, ...changes };
        emit({ type: "state", recording });
      };
      function detach() {
        for (const unsubscribe of off.splice(0)) unsubscribe();
        if (active === token) active = undefined;
      }
      const saving = new Map<string, ReturnType<typeof save>>();
      function saveOnce(row: NativeSegment) {
        const previous = saving.get(row.id);
        if (previous) return previous;
        const write = save(id, { ...row, id: id + row.id.slice(native.length) }, native);
        saving.set(row.id, write);
        // A failed confirmation blocks this take until replay. A second
        // decoder cannot publish different words for an already committed row.
        return write;
      }
      const announced = new Set<string>();
      function announce(row: NativeSegment, saved: Awaited<ReturnType<typeof save>>) {
        if (announced.has(row.id)) return;
        announced.add(row.id);
        emit({ type: "saved", recordingId: id, ...saved });
      }
      let writes = Promise.resolve();
      let started = false;
      let revision = 0;
      let preview = "";
      const running = () => valid() && started && !closing && !discarded && recording.capture === "recording";
      const partial = (text: string) => {
        if (text === preview) return;
        preview = text;
        emit({ type: "partial", recordingId: id, source: "mixed", text });
      };
      let began = Date.now(), pausedAt = 0;
      const level = (mic: number | null, system: number | null) => {
        if (!valid()) return;
        try { scope.onLevel?.(mic, system, (pausedAt || Date.now()) - began); }
        catch { /* A broken meter must not keep the microphone open. */ }
      };
      const silence = () => {
        revision++;
        partial("");
        level(null, null);
      };
      function stream(hasMic: boolean, hasSystem: boolean) {
        began = Date.now();
        const db = (level: number) => Number.isFinite(level) ? 60 * (Math.max(0, Math.min(1, level)) - 1) : null;
        if (scope.onLevel) off.push(bridge.onLevel(sample => {
          if (running()) level(hasMic ? db(sample.mic) : null, hasSystem ? db(sample.systemAudio) : null);
        }));
        if (!local || !bridge.recordingPreview) return;
        let reading = false;
        const timer = setInterval(async () => {
          if (reading || !running()) return;
          const before = revision;
          reading = true;
          try {
            const row = await bridge.recordingPreview!(native);
            if (running() && before === revision) partial([row?.mic, row?.system].filter(Boolean).join(" "));
          } catch { /* The final transcript has a separate reliable delivery path. */ }
          finally { reading = false; }
        }, 250);
        off.push(() => clearInterval(timer));
      }
      let noticed: string | undefined;
      try {
        off.push(bridge.onSegment(row => {
          if (!valid() || !row.id.startsWith(native + "-")) return;
          writes = writes.then(async () => {
            if (!valid() || discarded) return;
            const saved = await saveOnce(row);
            announce(row, saved);
          }).catch(() => {
            failed = true;
            emit({ type: "warning", recordingId: id, reason: "storage" });
          });
        }));
        off.push(bridge.onCaptureState(update => {
          if (!valid() || closing) return;
          // Every push carries the notice that is up, so it is said when it changes and not each time.
          const notice = update.notice ?? undefined;
          if (notice && notice !== noticed) scope.onInput?.("interrupted", notice);
          noticed = notice;
          if (update.fault || (started && update.state === "stopped")) {
            emit({ type: "warning", recordingId: id, reason: "input-lost" });
            if (!update.capturing) state({ capture: "interrupted" });
          }
        }));
        if (bind) await bind(native);
        if (queue) await documents.put(id, JSON.stringify(recording));
        if (!valid()) throw Error("Recording scope changed");
        const opened = await bridge.startCapture({ sessionId: native, mic, systemAudio: system,
          ...(local && { localSpeech: true }),
          ...(local && scope.attachment && bridge.recordingQueue && { receipts: true }) });
        started = true;
        if (!valid() || opened.sessionId !== native || (!opened.mic && !opened.systemAudio) ||
            (local && opened.transcribesAt !== "device")) throw Error(opened.notice ?? "Desktop capture unavailable");
        stream(opened.mic, opened.systemAudio);
        if (system && !opened.systemAudio) scope.onInput?.("unshared");
        if (opened.notice && opened.notice !== noticed) scope.onInput?.("interrupted", noticed = opened.notice);
      } catch (error) {
        if (started) await bridge.stopCapture().catch(() => {});
        else if (queue) await documents.remove(id).catch(() => {});
        detach();
        throw error;
      }
      let stopping: Promise<Recording> | undefined;
      const stop = () => {
        if (stopping) return stopping;
        closing = true;
        silence();
        stopping = (async () => {
          try {
            const summary = await bridge.stopCapture();
            await writes;
            // Tray stop and renderer stop can race. Only an exhausted native
            // queue proves that deleting a standalone journal is safe.
            let durationMs = summary.sessionId === native ? summary.durationMs : recording.durationMs;
            let pending = summary.sessionId !== native || !!summary.audioWaiting;
            if (queue && !failed && !discarded) {
              try {
                while (scope.isCurrent()) {
                  const row = await queue(id, "next");
                  if (!row) { pending = false; break; }
                  if (discarded) break;
                  const saved = await saveOnce(row);
                  announce(row, saved);
                  durationMs = Math.max(durationMs, row.endMs);
                }
              } catch { failed = true; }
            }
            state({ capture: "stopped", durationMs,
              transcription: failed ? "blocked" : pending ? "pending" : "complete" });
            if (queue && !discarded && scope.isCurrent()) {
              if (failed || pending) await documents.put(id, JSON.stringify(recording));
              else await documents.remove(id);
            }
            return recording;
          } finally { detach(); }
        })();
        return stopping;
      };
      const session: RecordingSession = {
        id, stop,
        subscribe(listener) {
          if (!scope.isCurrent() || discarded) throw Error("Recording unavailable");
          listeners.add(listener);
          listener({ type: "state", recording });
          for (const event of backlog.splice(0)) listener(event);
          return () => listeners.delete(listener);
        },
        async pause() {
          if (!valid() || closing || recording.capture !== "recording") throw Error("Cannot pause");
          await bridge.pauseCapture();
          pausedAt = Date.now();
          state({ capture: "paused" });
          silence();
        },
        async resume() {
          if (!valid() || closing || recording.capture !== "paused") throw Error("Cannot resume");
          await bridge.resumeCapture();
          began += Date.now() - pausedAt;
          pausedAt = 0;
          state({ capture: "recording" });
        },
        drain: () => writes,
        async shareSystemAudio() { return false; },
        async discard() {
          if (!scope.isCurrent()) throw Error("Recording scope changed");
          discarded = true;
          listeners.clear();
          await stop();
          if (!scope.isCurrent()) throw Error("Recording scope changed");
          if (bind) await bridge.recordingQueue!(native, "discard");
          if (queue) {
            await queue(id, "discard");
            await documents.remove(id);
          }
          await storage.discard(recording);
        },
      };
      return session;
    },
  };
}

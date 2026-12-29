import { openSlice, stopAndCollect, toBase64 } from "./blob";
import { browserCanRecord } from "./capabilities";
import { listenForCheckpoints } from "./checkpoint";
import { previewSpeech, recognizeDraft } from "./browserSpeech";
import { scheduleSpeechPreload } from "./preload";
import type { DictationEngine, DictationOptions, DictationFailure } from "./dictation";

// A preview is a replaceable guess over recent PCM. Only the complete, sealed
// MediaRecorder clip can produce a final. Neither path opens a storage journal.
export function browserDraft(options: DictationOptions): DictationEngine {
  let active: { stop(): void; cancel(): void } | undefined;
  const available = browserCanRecord();
  if (available) scheduleSpeechPreload();
  return {
    available,
    unavailable: available ? "" : "This browser can’t record audio.",
    open(handlers) {
      if (!available) return handlers.error("unsupported");
      if (active || options.busy?.()) return handlers.error("no-microphone");
      const gone = new AbortController();
      const preview = new AbortController();
      let stream: MediaStream | undefined, context: AudioContext | undefined;
      let clip: ReturnType<typeof openSlice> | undefined;
      let detach: (() => void) | undefined, unwatch: (() => void) | undefined;
      let timer: ReturnType<typeof setTimeout>, started = 0, stopping = false;
      let pending = false, frames = 0;
      const recent: Int16Array[] = [];
      const current = () => active === run && !gone.signal.aborted;
      function release() {
        preview.abort();
        detach?.();
        recent.length = 0;
        if (context) void context.close().catch(() => {});
        context = undefined;
        stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
        stream = undefined;
      }
      function cancel() {
        if (!current()) return;
        active = undefined;
        clearTimeout(timer);
        gone.abort();
        unwatch?.();
        if (clip) {
          clip.recorder.ondataavailable = clip.recorder.onerror = null;
          try { if (clip.recorder.state !== "inactive") clip.recorder.stop(); } catch { /* release tracks below */ }
          clip.parts.length = 0;
          clip = undefined;
        }
        release();
        options.status?.(null);
      }
      function fail(reason: DictationFailure) {
        if (!current()) return;
        cancel();
        handlers.error(reason);
      }
      function accept(bytes: Uint8Array) {
        if (preview.signal.aborted) return;
        recent.push(new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
        if (recent.length > 200) recent.shift();
        if (++frames < 12 || pending) return;
        frames = 0;
        const pcm = new Float32Array(recent.length * 1600);
        let n = 0;
        for (const frame of recent) for (const sample of frame) pcm[n++] = sample / 32768;
        if (!pcm.some(x => Math.abs(x) > 0.001)) return;
        pending = true;
        void previewSpeech(pcm, preview.signal).then(text => {
          if (!preview.signal.aborted && text.trim()) handlers.interim(text.trim());
        }, () => preview.abort()).finally(() => { pending = false; });
      }
      async function finish() {
        if (!clip) { cancel(); handlers.ended(); return; }
        const durationMs = Math.max(1, Date.now() - started);
        const sealed = stopAndCollect(clip.recorder, clip.parts);
        release();
        const audio = await sealed;
        if (!current()) return;
        if (!audio.size) return fail("unreachable");
        const base64 = await toBase64(audio);
        if (!current()) return;
        let text: string;
        try {
          text = await recognizeDraft(base64, gone.signal);
        } catch {
          if (!current()) return;
          if (navigator.onLine === false) return fail("offline");
          if (!options.toText || !options.canUpload || !(await options.canUpload())) return fail("unreachable");
          if (!current()) return;
          text = await options.toText({ base64, mimeType: audio.type, durationMs }, gone.signal);
        }
        if (!current()) return;
        cancel();
        handlers.interim("");
        if (text.trim()) handlers.final(text.trim());
        handlers.ended();
      }
      function stop() {
        if (!current() || stopping) return;
        stopping = true;
        clearTimeout(timer);
        options.status?.("typing");
        timer = setTimeout(() => fail("unreachable"), 120000);
        void finish().catch(() => fail("unreachable"));
      }
      const run = { stop, cancel };
      active = run;
      unwatch = options.onRevoke?.(() => fail("denied"));
      options.status?.("opening");
      try {
        context = new AudioContext();
        void context.resume().catch(() => {});
      } catch { /* The full clip can still be transcribed. */ }
      async function start() {
        const input = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!current()) { input.getTracks().forEach(track => track.stop()); return; }
        stream = input;
        clip = openSlice(input, 32000);
        started = Date.now();
        clip.recorder.onerror = () => fail("no-microphone");
        for (const track of input.getAudioTracks()) track.onended = stop;
        timer = setTimeout(stop, 180000);
        if (context) detach = listenForCheckpoints(context, input, accept, () => preview.abort());
        options.status?.("listening");
      }
      void start().catch(error => fail(error?.name === "NotAllowedError" ? "denied" : "no-microphone"));
    },
    finalize() { active?.stop(); },
    abandon() { active?.cancel(); },
  };
}

import type { RecordingScope } from "./storage";
import type { AudioChunk, Recording, RecordingHost, SavedAudio, Source } from "./index.js";
import { openSlice, stopAndCollect, toBase64 } from "./blob";
import { buildGraph, shareSystemAudio, rmsDbfs, type AudioGraph } from "./capabilities";
import { livePreview } from "./livePreview";
import { microphoneRefused } from "./microphone";
import { listenForCheckpoints } from "./checkpoint";
import { browserSpeechSupported, recognizeAudio, warmBrowserSpeech } from "./browserSpeech";
import { preloadSpeechAssets, scheduleSpeechPreload, speechAssetsReady } from "./preload";

type Position = Pick<SavedAudio, "source" | "sequence" | "startMs">;

/** Storage belongs to the signed-in app. All operations must enforce its original scope. */
export interface BrowserJournal extends Pick<RecordingHost,
  "ownerId" | "workspaceId" | "isCurrent" | "pending" | "commit" | "confirm" |
  "settled" | "canUpload" | "beforeUpload" | "cloud"> {
  begin(recording: Recording): Promise<void>;
  checkpoint(recording: Recording, position: Position, part: number, pcm: Uint8Array): Promise<void>;
  /** Atomically supersede the checkpoints at this position and return an opaque key. */
  save(recording: Recording, slice: Omit<SavedAudio, "localHandle">, audio: Blob): Promise<string>;
  read(chunk: AudioChunk): Promise<Blob>;
  finish(recording: Recording): Promise<void>;
  interrupted?(id: string): void;
  discard(recording: Recording): Promise<void>;
}

export function createBrowserHost(store: BrowserJournal, scope?: RecordingScope): RecordingHost {
  scheduleSpeechPreload();
  return {
    ownerId: store.ownerId, workspaceId: store.workspaceId,
    newId: () => scope?.attachment?.id() ?? crypto.randomUUID(),
    settled: chunk => store.settled?.(chunk),
    isCurrent: () => store.isCurrent(),
    async prepare() {
      if (!browserSpeechSupported()) return "unsupported";
      await preloadSpeechAssets().catch(() => {});
      return speechAssetsReady() ? "ready" : "pending";
    },
    pending: () => store.pending(),
    commit: batch => store.commit(batch),
    confirm: (chunk, retention) => store.confirm(chunk, retention),
    canUpload: (id, recording) => store.canUpload?.(id, recording) === true,
    beforeUpload: async recording => { await store.beforeUpload?.(recording); },
    cloud: store.cloud?.bind(store),
    async local(chunk) {
      if (!browserSpeechSupported()) throw Error("Device speech unavailable");
      const text = await recognizeAudio(await toBase64(await store.read(chunk)));
      if (text === null) throw Error("Speech recognition returned no result");
      return text ? [{ text }] : [];
    },
    async open(recording, sink) {
      const streams: MediaStream[] = [];
      const contexts: AudioContext[] = [];
      const sources = recording.sources;
      if (sources.includes("mixed") && sources.length !== 1) throw Error("Choose a mix or separate inputs");
      const inputs: [Source, MediaStream, AudioContext | undefined][] = [];
      const writes = new Set<Promise<void>>();
      const stops: (() => void)[] = [];
      let timer: ReturnType<typeof setInterval> | undefined;
      let failure: unknown;
      let ready: Promise<void>;
      let released = false;
      let elapsed = 0, started = 0, sequence = 0;
      let mic: MediaStream | null = null;
      let mixedGraph: AudioGraph | null = null;
      let shared: MediaStream | null = null;
      let meter: ReturnType<typeof setInterval> | undefined;
      function startMeter() {
        if (!scope?.onLevel || !mixedGraph?.analyser) return;
        const read = (node: AnalyserNode | null) => {
          if (!node) return null;
          const data = new Float32Array(node.fftSize);
          node.getFloatTimeDomainData(data);
          return rmsDbfs(data);
        };
        meter = setInterval(() => {
          try {
            if (mixedGraph) scope.onLevel?.(read(mixedGraph.analyser), read(mixedGraph.callAnalyser),
              elapsed + performance.now() - started);
          } catch { /* The meter cannot interrupt audio. */ }
        }, 100);
        stops.push(() => { clearInterval(meter); scope.onLevel?.(null, null, elapsed); });
      }
      function watchShared(stream: MediaStream) {
        for (const track of stream.getAudioTracks()) track.onended = () => {
          if (released || stream !== shared) return;
          shared = null;
          // The picture is still shared, and the browser keeps its sharing bar up until every track is let go.
          for (const other of stream.getTracks()) other.stop();
          scope?.onInput?.("unshared");
        };
      }
      const previews = new Set<ReturnType<typeof livePreview>>();
      let slices: ReturnType<typeof startSlice>[] = [];
      const track = (write: Promise<void>) => {
        writes.add(write);
        void write.catch(error => { failure = error; sink.warning("storage"); })
          .finally(() => writes.delete(write));
      };
      function release() {
        released = true;
        clearInterval(timer);
        for (const stop of stops.splice(0)) stop();
        for (const stream of streams) for (const track of stream.getTracks()) track.stop();
        for (const context of contexts) void context.close().catch(() => {});
      }
      function startSlice([source, stream]: typeof inputs[number]) {
        return { ...openSlice(stream), source, sequence, startMs: elapsed, part: 0 };
      }
      function start() {
        if (released || !store.isCurrent()) throw Error("Recording unavailable");
        started = performance.now();
        slices = inputs.map(startSlice);
        for (const [source, stream, context] of inputs) {
          const preview = recording.policy.mode === "off" ? undefined :
            livePreview(stream, recording.locale, text => {
              if (store.isCurrent()) sink.partial(source, text);
            });
          if (preview) {
            previews.add(preview);
            stops.push(() => { previews.delete(preview); preview.close(); });
          }
          if (!context) { sink.warning("storage"); continue; }
          stops.push(listenForCheckpoints(context, stream, bytes => {
            const live = slices.find(slice => slice.source === source);
            if (!live || !store.isCurrent()) return;
            const position = { source, sequence: live.sequence, startMs: live.startMs };
            const part = live.part++;
            track(ready.then(async () => {
              if (store.isCurrent()) await store.checkpoint(recording, position, part, bytes);
            }));
            preview?.accept(bytes);
          }, () => sink.warning("storage")));
        }
        startMeter();
        timer = setInterval(() => rotate(true), 4000);
      }
      function rotate(again: boolean) {
        if (!slices.length) return;
        const previous = slices;
        const now = performance.now();
        elapsed += Math.max(1, Math.round(now - started));
        const endMs = elapsed;
        started = now;
        sequence++;
        slices = [];
        if (again && store.isCurrent()) {
          for (const preview of previews) preview.boundary();
          try { slices = inputs.map(startSlice); }
          catch { release(); sink.warning("input-lost"); }
        } else {
          clearInterval(timer);
          for (const stop of stops.splice(0)) stop();
          if (!store.isCurrent()) release();
        }
        // Preserve the checkpoint ordering at rotation even on slow disks.
        const prior = Promise.allSettled([...writes]);
        for (const { recorder, parts, source, sequence, startMs } of previous) {
          track((async () => {
            const blob = await stopAndCollect(recorder, parts);
            await ready;
            await prior;
            if (!store.isCurrent()) return;
            if (!blob.size) throw Error("Empty audio slice");
            const slice = { source, sequence, startMs, endMs, mimeType: blob.type };
            const localHandle = await store.save(recording, slice, blob);
            if (store.isCurrent()) void sink.chunk({ ...slice, localHandle });
          })());
        }
      }
      async function flush() {
        await Promise.allSettled([...writes]);
        if (failure) throw failure;
      }
      try {
        const mix = sources.includes("mixed");
        shared = mix || sources.includes("system") ? await shareSystemAudio() : null;
        if (shared) streams.push(shared);
        else if ((mix && !scope?.attachment) || sources.includes("system")) throw Error("No shared audio");
        mic = mix || sources.includes("microphone")
          ? await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => { throw microphoneRefused(); }) : null;
        if (mic) streams.push(mic);
        for (const stream of streams) {
          for (const track of stream.getAudioTracks()) track.onended = () => sink.warning("input-lost");
        }
        // The system took the input, as for a call. The recorder keeps running and hears silence until it is back.
        // A mute shorter than this, as while headphones connect, is not worth a sentence that stays on the screen.
        for (const track of mic?.getAudioTracks() ?? []) {
          let told = false;
          track.addEventListener("mute", () => {
            setTimeout(() => {
              if (!track.muted || released || !slices.length) return;
              told = true;
              scope?.onInput?.("interrupted");
            }, 2000);
          });
          track.addEventListener("unmute", () => {
            if (told && !released) scope?.onInput?.("back");
            told = false;
          });
        }
        for (const source of sources) {
          const stream = source === "system" ? shared! : mic!;
          const graph = await buildGraph(stream, mix ? shared : null);
          if (graph) contexts.push(graph.context);
          if (stream === mic) mixedGraph = graph;
          if (mix && !graph?.mixed) {
            if (!scope?.attachment) throw Error("Audio mixing unavailable");
            for (const track of shared?.getTracks() ?? []) track.stop();
            shared = null;
            scope.onInput?.("unshared");
          } else if (mix && shared) {
            watchShared(shared);
            scope?.onInput?.("shared");
          }
          inputs.push([source, graph?.mixed ?? stream, graph?.context]);
        }
        start();
        ready = store.begin(recording);
        if (recording.policy.mode !== "off" && browserSpeechSupported()) warmBrowserSpeech();
        await ready;
      } catch (error) { release(); throw error; }
      return {
        async shareSystemAudio() {
          if (!mic || released || !slices.length || inputs.length !== 1) return false;
          if (shared) return true;
          const display = await shareSystemAudio();
          const graph = display && await buildGraph(mic, display);
          if (!display || !graph?.mixed || released || !slices.length || !store.isCurrent()) {
            for (const track of display?.getTracks() ?? []) track.stop();
            if (graph) void graph.context.close().catch(() => {});
            scope?.onInput?.("unshared");
            return false;
          }
          rotate(false);
          shared = display;
          streams.push(display);
          watchShared(display);
          contexts.push(graph.context);
          mixedGraph = graph;
          inputs[0] = [sources[0]!, graph.mixed, graph.context];
          try { start(); } catch (error) { release(); throw error; }
          scope?.onInput?.("shared");
          return true;
        },
        async pause() {
          rotate(false);
          for (const stream of streams) for (const track of stream.getAudioTracks()) track.enabled = false;
          // The tracks are already paused. Preserve the storage failure for
          // stop(), while allowing the caller to resume the actual device.
          await flush().catch(() => sink.warning("storage"));
        },
        async resume() {
          if (!store.isCurrent()) throw Error("Recording scope changed");
          for (const stream of streams) for (const track of stream.getAudioTracks()) track.enabled = true;
          try { start(); } catch (error) { release(); throw error; }
        },
        async stop() {
          rotate(false);
          release();
          try {
            await flush();
            if (store.isCurrent()) await store.finish({ ...recording, durationMs: elapsed, capture: "stopped" });
          } finally { store.interrupted?.(recording.id); }
        },
        async discard() {
          slices = [];
          release();
          await Promise.allSettled([...writes]);
          try { if (store.isCurrent()) await store.discard(recording); }
          finally { store.interrupted?.(recording.id); }
        },
      };
    },
  };
}

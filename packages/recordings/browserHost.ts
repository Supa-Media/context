import type { AudioChunk, Recording, RecordingHost, SavedAudio, Source } from "./index.js";
import { openSlice, stopAndCollect, toBase64 } from "./blob";
import { buildGraph, shareSystemAudio } from "./capabilities";
import { listenForCheckpoints } from "./checkpoint";
import { browserSpeechSupported, recognizeAudio, warmBrowserSpeech } from "./browserSpeech";
import { preloadSpeechAssets, scheduleSpeechPreload, speechAssetsReady } from "./preload";

type Position = Pick<SavedAudio, "source" | "sequence" | "startMs">;

/** Storage belongs to the signed-in app. All operations must enforce its original scope. */
export interface BrowserJournal extends Pick<RecordingHost,
  "ownerId" | "workspaceId" | "isCurrent" | "pending" | "commit" | "confirm" |
  "canUpload" | "beforeUpload" | "cloud"> {
  begin(recording: Recording): Promise<void>;
  checkpoint(recording: Recording, position: Position, part: number, pcm: Uint8Array): Promise<void>;
  /** Atomically supersede the checkpoints at this position and return an opaque key. */
  save(recording: Recording, slice: Omit<SavedAudio, "localHandle">, audio: Blob): Promise<string>;
  read(chunk: AudioChunk): Promise<Blob>;
  finish(recording: Recording): Promise<void>;
  interrupted?(id: string): void;
  discard(recording: Recording): Promise<void>;
}

export function createBrowserHost(store: BrowserJournal): RecordingHost {
  scheduleSpeechPreload();
  return {
    ownerId: store.ownerId, workspaceId: store.workspaceId,
    newId: () => crypto.randomUUID(),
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
          if (!context) { sink.warning("storage"); continue; }
          stops.push(listenForCheckpoints(context, stream, bytes => {
            const live = slices.find(slice => slice.source === source);
            if (!live || !store.isCurrent()) return;
            const position = { source, sequence: live.sequence, startMs: live.startMs };
            const part = live.part++;
            track(ready.then(async () => {
              if (store.isCurrent()) await store.checkpoint(recording, position, part, bytes);
            }));
          }, () => sink.warning("storage")));
        }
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
        const shared = mix || sources.includes("system") ? await shareSystemAudio() : null;
        if (shared) streams.push(shared);
        else if (mix || sources.includes("system")) throw Error("No shared audio");
        const mic = mix || sources.includes("microphone")
          ? await navigator.mediaDevices.getUserMedia({ audio: true }) : null;
        if (mic) streams.push(mic);
        for (const stream of streams) {
          for (const track of stream.getAudioTracks()) track.onended = () => sink.warning("input-lost");
        }
        for (const source of sources) {
          const stream = source === "system" ? shared! : mic!;
          const graph = await buildGraph(stream, mix ? shared : null);
          if (graph) contexts.push(graph.context);
          if (mix && !graph?.mixed) throw Error("Audio mixing unavailable");
          inputs.push([source, graph?.mixed ?? stream, graph?.context]);
        }
        start();
        ready = store.begin(recording);
        if (recording.policy.mode !== "off" && browserSpeechSupported()) warmBrowserSpeech();
        await ready;
      } catch (error) { release(); throw error; }
      return {
        async pause() {
          rotate(false);
          for (const stream of streams) for (const track of stream.getAudioTracks()) track.enabled = false;
          await flush();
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

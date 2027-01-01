import { AppState, Platform } from "react-native";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import { digestStringAsync, CryptoDigestAlgorithm, randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { createRecordingSDK, type RecordingHost } from "./index.js";
import { deviceStorage, saved, scopeKey, validTrack, type Documents, type RecordingScope } from "./storage";
import { createExpoSpool } from "./expo/spool";
import { linkWav, speechHost } from "./expo/apple";
import { configureAudioSession } from "./expo/audioSession";
import { createDevice, type DeviceState } from "./expo/device";
import { createPauseWatch } from "./expo/pauseWatch";
import { createSilenceWatch } from "./expo/silence";
import { readRange } from "./expo/recordingFiles";
import { microphoneRefused } from "./microphone";
import { LONGEST_PIECE_MS, pieceBytes, SHORTEST_PIECE_MS } from "./pauseCut";
import { alignToFrame, parseWavHeader, pcmBytesForMs, pcmDurationMs, wavFile, WAV_HEADER_SCAN_BYTES, WAV_MIME, type PcmFormat } from "./wav";

export type { RecordingScope } from "./storage";

function documents(root: string): Documents {
  const dir = new Directory(Paths.document, root, "entries");
  function entry(key: string) {
    if (!/^[a-z0-9-]+$/.test(key)) throw Error("Invalid storage key");
    return new File(dir, key);
  }
  return {
    async keys() { return dir.exists ? dir.list().map(file => file.name) : []; },
    async get(key) {
      const file = entry(key);
      return file.exists ? file.textSync() : undefined;
    },
    async put(key, value) {
      dir.create({ idempotent: true, intermediates: true });
      const file = entry(key);
      if (file.exists) return;
      const part = new File(dir, key + ".part");
      part.create({ overwrite: true });
      part.write(value);
      part.move(file);
    },
    async remove(key) {
      const file = /^[a-z0-9-]+\.part$/.test(key) ? new File(dir, key) : entry(key);
      if (file.exists) file.delete();
    },
  };
}

export async function connectNativeDriver(scope: RecordingScope) {
  const root = "recordings-" + await digestStringAsync(CryptoDigestAlgorithm.SHA256, scopeKey(scope));
  const ios = Platform.OS === "ios";
  const spool = scope.attachment?.spool ?? createExpoSpool({
    root, linkWav, isMeetingId: validTrack, homeOf: id => id,
    currentAccount: () => scope.isCurrent() ? "private" : null,
    currentTypingEpoch: () => scope.isCurrent() ? 0 : -1,
  });
  const store = deviceStorage(scope, spool, documents(root));
  const host: RecordingHost = {
    ...store,
    newId: () => scope.attachment?.id() ?? randomUUID().toLowerCase(),
    async prepare() { return speechHost() ? "ready" : "unsupported"; },
    async local(chunk) {
      const engine = speechHost();
      if (!engine || chunk.mimeType !== WAV_MIME) throw Error("Local speech unavailable");
      const text = await engine.recognizeMeeting(await store.readBase64(chunk));
      if (typeof text !== "string") throw Error("Local speech unavailable");
      return text.trim() ? [{ text: text.trim() }] : [];
    },
    async open(recording, sink) {
      if (recording.sources.length !== 1 || recording.sources[0] !== "microphone") throw Error("Microphone required");
      if (!(await getRecordingPermissionsAsync()).granted && !(await requestRecordingPermissionsAsync()).granted) {
        throw microphoneRefused();
      }
      const background = await configureAudioSession(ios ? "ios" : "android");
      if (!background) scope.onInput?.("background");
      await store.begin(recording);
      const state: DeviceState = {
        continuous: ios, device: null, statusSubscription: null, pcmFormat: null, pcmRead: 0,
        inFlightUris: new Set(), account: scope.attachment ? scope.ownerId : "private", sessionKey: store.track(recording.id, "microphone"),
        localOnly: ios && recording.policy.mode !== "local-first", epoch: scope.attachment?.epoch ?? 0,
        chunkIndex: 0, chunkStartOffsetMs: 0, chunkStartedAtMs: 0, sessionWarning: null,
      };
      let meter: ReturnType<typeof setInterval> | undefined;
      let retry: ReturnType<typeof setTimeout> | undefined;
      let recovering = false;
      function stopMeter() {
        clearInterval(meter);
        scope.onLevel?.(null, null, state.chunkStartOffsetMs);
      }
      let taken = false;
      function sayTaken() {
        taken = true;
        scope.onInput?.("interrupted");
      }
      function sayBack() {
        if (taken) scope.onInput?.("back");
        taken = false;
      }
      /** An iPhone stops the recorder instead, which `pauses` sees. */
      const silence = createSilenceWatch({ told: sayTaken, back: sayBack });
      function interrupt(interruptedAt = Date.now(), wait = 2000) {
        if (ending || recovering) return;
        recovering = true;
        silence.restart();
        sayTaken();
        stopMeter();
        rotation = rotation.then(async () => {
          if (ending) return;
          try { await seal(); } catch { sink.warning("storage"); }
          function retryInput() {
            if (ending || !store.isCurrent()) return;
            retry = setTimeout(() => {
              rotation = rotation.then(async () => {
                if (ending || !store.isCurrent()) return;
                if (!(await getRecordingPermissionsAsync()).granted) {
                  sink.warning("input-lost");
                  return;
                }
                const previous = state.chunkStartOffsetMs;
                state.chunkStartOffsetMs += Math.max(0, Date.now() - interruptedAt);
                try { await open(); }
                catch (error) {
                  state.chunkStartOffsetMs = previous;
                  await driver.releaseDevice();
                  throw error;
                }
                recovering = false;
              }).catch(() => { wait = 2000; retryInput(); });
            }, wait);
          }
          retryInput();
        });
      }
      const driver = createDevice(state, {
        audioSpool: () => spool,
        onStatus(status) { if (status.hasError) interrupt(); },
      });
      let timer: ReturnType<typeof setInterval> | undefined;
      let rotation = Promise.resolve();
      let ending = false;
      // A transient spool failure must not abandon an Android file, or let
      // a later rotation reuse its position. Retry before sealing the next file.
      type Placement = Parameters<typeof spool.keep>[0];
      type Source = Parameters<typeof spool.keep>[1];
      const pendingFiles = new Map<string, { placement: Placement; source: Source; marker: DeviceState["android"] }>();
      function retryFiles() {
        if (!store.isCurrent()) return;
        for (const [uri, failed] of pendingFiles) {
          const row = spool.keep(failed.placement, failed.source, state.epoch);
          if (!row) continue;
          failed.marker?.close();
          pendingFiles.delete(uri);
          state.inFlightUris.delete(uri);
          store.claim(row);
          void sink.chunk(saved(row, "microphone"));
        }
      }
      function save(source: Parameters<typeof spool.keep>[1], durationMs: number) {
        const placement = { meetingId: state.sessionKey, account: state.account, index: state.chunkIndex,
          offsetMs: state.chunkStartOffsetMs, localOnly: state.localOnly, durationMs };
        const row = spool.keep(placement, source, state.epoch);
        if (!row) {
          if (source.kind !== "file") throw Error("Recording storage failed");
          pendingFiles.set(source.uri, { placement, source, marker: state.android });
          state.android = undefined;
          state.inFlightUris.add(source.uri);
          state.chunkIndex++;
          state.chunkStartOffsetMs += durationMs;
          sink.warning("storage");
          return;
        }
        state.android?.close();
        state.android = undefined;
        store.claim(row);
        state.chunkIndex++;
        state.chunkStartOffsetMs += durationMs;
        state.activeWav?.advance(state.chunkIndex, state.chunkStartOffsetMs, state.pcmRead);
        void sink.chunk(saved(row, "microphone"));
      }
      let copiedAt = 0;
      function slice(final: boolean) {
        const uri = state.device?.uri;
        if (!uri) throw Error("Audio unavailable");
        const file = new File(uri);
        const size = file.size;
        if (!Number.isSafeInteger(size) || size <= 0 || size < state.pcmRead) throw Error("Audio unavailable");
        if (!state.pcmFormat) {
          const header = readRange(file, 0, Math.min(size, WAV_HEADER_SCAN_BYTES));
          const format = header && parseWavHeader(header);
          if (!format) throw Error("Incomplete audio header");
          state.pcmFormat = format;
          state.pcmRead = format.dataOffset;
        }
        const format = state.pcmFormat;
        const longest = pcmBytesForMs(LONGEST_PIECE_MS, format);
        while (state.pcmRead < size) {
          const unread = Math.min(longest, alignToFrame(size - state.pcmRead, format));
          if (!unread || (!final && unread < pcmBytesForMs(SHORTEST_PIECE_MS, format))) break;
          const heard = readRange(file, state.pcmRead, unread);
          if (!heard || heard.length !== unread) throw Error("Incomplete audio");
          const length = pieceBytes(heard, format, final);
          if (!length) break;
          state.pcmRead += length;
          try {
            save({ kind: "bytes", bytes: wavFile(heard.subarray(0, length), format), mimeType: WAV_MIME },
              Math.max(1, pcmDurationMs(length, format)));
            // The copy went with the piece. What the piece left behind, up to half of it, needs its own at once.
            copiedAt = 0;
          } catch (error) { state.pcmRead -= length; throw error; }
        }
        if (!final) copyUnsaved(file, size, format);
      }
      /** A build that cannot protect the recorder's own file keeps a copy of what is not in a piece yet. */
      function copyUnsaved(file: File, size: number, format: PcmFormat) {
        const copy = state.activeWav?.copy;
        const unread = alignToFrame(size - state.pcmRead, format);
        if (!copy || !unread || Date.now() - copiedAt < 2000) return;
        const pcm = readRange(file, state.pcmRead, unread);
        if (!pcm || pcm.length !== unread) return;
        copiedAt = Date.now();
        copy(wavFile(pcm, format));
      }
      let openedAtOffset = 0;
      const pauses = createPauseWatch({
        input: () => state.device,
        allowed: () => background || AppState?.currentState === "active",
        freshStarts: async () => AppState?.currentState === "active" && await driver.freshStarts(),
        flush: () => slice(true),
        /** The recorder's file has no gap in it, so what it writes next is moved to where the clock is. */
        catchUp() {
          const format = state.pcmFormat;
          const unread = format && state.device?.uri
            ? pcmDurationMs(Math.max(0, new File(state.device.uri).size - state.pcmRead), format) : 0;
          const clock = openedAtOffset + Date.now() - state.chunkStartedAtMs;
          if (clock - state.chunkStartOffsetMs - unread < 1000) return;
          slice(true);
          state.chunkStartOffsetMs = Math.max(state.chunkStartOffsetMs, clock);
          state.activeWav?.advance(state.chunkIndex, state.chunkStartOffsetMs, state.pcmRead);
        },
        told: sayTaken,
        back: sayBack,
        reopen: pausedAt => interrupt(pausedAt, 0),
      });
      async function open() {
        openedAtOffset = state.chunkStartOffsetMs;
        if (!store.isCurrent()) throw Error("Recording scope changed");
        await driver.openDevice();
        await driver.openChunk();
        pauses.reset();
        if (state.device?.isRecording !== false && !silence.silent()) sayBack();
        if (state.sessionWarning) sink.warning("storage");
        if (scope.onLevel) meter = setInterval(() => {
          try {
            const db = state.device?.getStatus().metering ?? null;
            if (!ios) silence.heard(db);
            scope.onLevel?.(db, null,
              openedAtOffset + Date.now() - state.chunkStartedAtMs);
          } catch { /* Meter only. */ }
        }, 100);
      }
      async function seal() {
        stopMeter();
        const input = state.device;
        if (!input) return;
        try {
          await input.stop();
          retryFiles();
          if (ios) slice(true);
          else if (input.uri) save({ kind: "file", uri: input.uri, mimeType: "audio/mp4" },
            Math.max(1, Date.now() - state.chunkStartedAtMs));
          else throw Error("Audio unavailable");
        } catch (error) {
          // Preserve the protected WAV and original input for recovery.
          if (ios) {
            // Recovery may recreate multiple slices. Never share a sequence
            // number with this file, even if the microphone returns first.
            const elapsed = Math.max(0, Date.now() - state.chunkStartedAtMs);
            let slots = Math.ceil(elapsed / 3000) + 1;
            try {
              const size = input.uri ? new File(input.uri).size : 0;
              if (size > 0) slots = Math.max(slots, Math.ceil(size / 32000));
            } catch { /* Reserve from the capture clock if the volume is offline. */ }
            state.chunkIndex += slots;
            state.chunkStartOffsetMs = Math.max(state.chunkStartOffsetMs, openedAtOffset + elapsed);
          }
          if (!ios && state.android) {
            state.chunkIndex++;
            state.chunkStartOffsetMs += Math.max(1, Date.now() - state.chunkStartedAtMs);
          }
          // The protected name is what recovery reads, so an iPhone's own is not kept beside it. Nor is anything kept
          // for somebody who has signed out.
          const spare = ios && ((!!state.activeWav && !state.activeWav.copy) || !store.isCurrent());
          state.activeWav?.interrupted?.();
          state.activeWav = undefined;
          if (input.uri && !spare) state.inFlightUris.add(input.uri);
          store.interrupted(recording.id);
          sink.warning("storage");
          throw error;
        } finally { await driver.releaseDevice(); }
      }
      async function start() {
        ending = false;
        recovering = false;
        silence.restart();
        try { await open(); } catch (error) {
          await driver.releaseDevice();
          store.interrupted(recording.id);
          throw error;
        }
        timer = setInterval(() => {
          rotation = rotation.then(async () => {
            if (ending || recovering) return;
            if (!store.isCurrent()) {
              clearInterval(timer);
              stopMeter();
              state.activeWav?.interrupted?.();
              state.activeWav = undefined;
              store.interrupted(recording.id);
              await driver.releaseDevice();
              return;
            }
            if (ios) { if (await pauses.poll()) slice(false); }
            else {
              await seal();
              if (!ending && !recovering && store.isCurrent()) await open();
            }
          }).catch(() => {
            if (!ios) {
              store.interrupted(recording.id);
              interrupt();
            }
            sink.warning("storage");
          });
        }, ios ? 500 : 4000);
      }
      async function pause(stopping = false) {
        ending = true;
        clearTimeout(retry);
        clearInterval(timer);
        await rotation;
        try { await seal(); }
        catch (error) {
          sink.warning("storage");
          if (stopping) throw error;
        }
        retryFiles();
      }
      await start();
      if (recording.policy.mode !== "off") {
        void speechHost()?.authorizeSpeech().catch(() => sink.warning("permission"));
      }
      return {
        pause, resume: start,
        async stop() {
          try { await pause(true); }
          finally {
            for (const failed of pendingFiles.values()) failed.marker?.interrupted();
            if (pendingFiles.size) store.interrupted(recording.id);
          }
          if (pendingFiles.size) throw Error("Recording storage failed");
          await store.finish({ ...recording, capture: "stopped", durationMs: state.chunkStartOffsetMs });
        },
        async discard() {
          ending = true;
          stopMeter();
          clearTimeout(retry);
          clearInterval(timer);
          await rotation;
          await driver.releaseDevice();
          await store.discard(recording);
        },
      };
    },
  };
  return { ...createRecordingSDK(host), transcript: store.transcript, readBase64: store.readBase64 };
}

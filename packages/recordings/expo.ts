import { Platform } from "react-native";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import { digestStringAsync, CryptoDigestAlgorithm, randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { createRecordingSDK, type RecordingHost } from "./index.js";
import { deviceStorage, saved, scopeKey, trackId, validTrack, type Documents, type RecordingScope } from "./storage";
import { createExpoSpool } from "./expo/spool";
import { linkWav, speechHost } from "./expo/apple";
import { configureAudioSession } from "./expo/audioSession";
import { createDevice, type DeviceState } from "./expo/device";
import { readRange } from "./expo/recordingFiles";
import { alignToFrame, parseWavHeader, pcmBytesForMs, pcmDurationMs, wavFile, WAV_HEADER_SCAN_BYTES, WAV_MIME } from "./wav";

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
      const file = entry(key);
      if (file.exists) file.delete();
    },
  };
}

export async function createExpoRecordings(scope: RecordingScope) {
  const root = "recordings-" + await digestStringAsync(CryptoDigestAlgorithm.SHA256, scopeKey(scope));
  const ios = Platform.OS === "ios";
  const spool = createExpoSpool({
    root, linkWav, isMeetingId: validTrack, homeOf: id => id,
    currentAccount: () => scope.isCurrent() ? "private" : null,
    currentTypingEpoch: () => scope.isCurrent() ? 0 : -1,
  });
  const store = deviceStorage(scope, spool, documents(root));
  const host: RecordingHost = {
    ...store,
    newId: () => randomUUID().toLowerCase(),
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
        throw Error("Microphone permission required");
      }
      if (!await configureAudioSession(ios ? "ios" : "android")) sink.warning("input-lost");
      await store.begin(recording);
      const state: DeviceState = {
        continuous: ios, device: null, statusSubscription: null, pcmFormat: null, pcmRead: 0,
        inFlightUris: new Set(), account: "private", sessionKey: trackId(recording.id, "microphone"),
        localOnly: ios && recording.policy.mode !== "local-first", epoch: 0,
        chunkIndex: 0, chunkStartOffsetMs: 0, chunkStartedAtMs: 0, sessionWarning: null,
      };
      const driver = createDevice(state, {
        audioSpool: () => spool,
        onStatus(status) { if (status.hasError) sink.warning("input-lost"); },
      });
      let timer: ReturnType<typeof setInterval> | undefined;
      let rotation = Promise.resolve();
      let ending = false;
      let rotationFailure: unknown;
      function save(source: Parameters<typeof spool.keep>[1], durationMs: number) {
        const row = spool.keep({ meetingId: state.sessionKey, account: state.account, index: state.chunkIndex,
          offsetMs: state.chunkStartOffsetMs, localOnly: state.localOnly, durationMs }, source, 0);
        if (!row) throw Error("Recording storage failed");
        state.chunkIndex++;
        state.chunkStartOffsetMs += durationMs;
        state.activeWav?.advance(state.chunkIndex, state.chunkStartOffsetMs, state.pcmRead);
        void sink.chunk(saved(row));
      }
      function slice(final: boolean) {
        const uri = state.device?.uri;
        if (!uri) throw Error("Audio unavailable");
        const file = new File(uri);
        const size = file.size;
        if (!state.pcmFormat) {
          const header = readRange(file, 0, Math.min(size, WAV_HEADER_SCAN_BYTES));
          const format = header && parseWavHeader(header);
          if (!format) throw Error("Incomplete audio header");
          state.pcmFormat = format;
          state.pcmRead = format.dataOffset;
        }
        const format = state.pcmFormat;
        const limit = pcmBytesForMs(3000, format);
        while (state.pcmRead < size) {
          const length = Math.min(limit, alignToFrame(size - state.pcmRead, format));
          if (!length || (!final && length < limit)) break;
          const pcm = readRange(file, state.pcmRead, length);
          if (!pcm || pcm.length !== length) throw Error("Incomplete audio");
          state.pcmRead += length;
          try {
            save({ kind: "bytes", bytes: wavFile(pcm, format), mimeType: WAV_MIME },
              Math.max(1, pcmDurationMs(length, format)));
          } catch (error) { state.pcmRead -= length; throw error; }
        }
      }
      async function open() {
        if (!store.isCurrent()) throw Error("Recording scope changed");
        await driver.openDevice();
        await driver.openChunk();
        if (state.sessionWarning) sink.warning("storage");
      }
      async function seal() {
        const input = state.device;
        if (!input) return;
        try {
          await input.stop();
          if (ios) slice(true);
          else if (input.uri) save({ kind: "file", uri: input.uri, mimeType: "audio/mp4" },
            Math.max(1, Date.now() - state.chunkStartedAtMs));
          else throw Error("Audio unavailable");
        } catch (error) {
          // Preserve the protected WAV and original input for recovery.
          state.activeWav = undefined;
          if (input.uri) state.inFlightUris.add(input.uri);
          store.interrupted(recording.id);
          sink.warning("storage");
          throw error;
        } finally { await driver.releaseDevice(); }
      }
      async function start() {
        ending = false;
        try { await open(); } catch (error) {
          await driver.releaseDevice();
          store.interrupted(recording.id);
          throw error;
        }
        timer = setInterval(() => {
          rotation = rotation.then(async () => {
            if (ending) return;
            if (!store.isCurrent()) { clearInterval(timer); await driver.releaseDevice(); return; }
            if (ios) slice(false);
            else { await seal(); if (!ending) await open(); }
          }).catch(error => {
            if (!ios) {
              rotationFailure = error;
              clearInterval(timer);
              store.interrupted(recording.id);
            }
            sink.warning("storage");
          });
        }, ios ? 500 : 4000);
      }
      async function pause() {
        ending = true;
        clearInterval(timer);
        await rotation;
        if (rotationFailure) {
          await driver.releaseDevice();
          throw rotationFailure;
        }
        await seal();
      }
      await start();
      if (recording.policy.mode !== "off") {
        void speechHost()?.authorizeSpeech().catch(() => sink.warning("permission"));
      }
      return {
        pause, resume: start,
        async stop() {
          await pause();
          await store.finish({ ...recording, capture: "stopped", durationMs: state.chunkStartOffsetMs });
        },
        async discard() {
          ending = true;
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

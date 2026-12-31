/**
 * The phone's microphone for one spoken message, over the same module meetings record with (`expo-audio`, in every
 * build). A small speech-sized file, read into memory and deleted the moment the recording ends, whatever happens next.
 */

import { AudioModule, getRecordingPermissionsAsync, requestRecordingPermissionsAsync, setAudioModeAsync, type AudioRecorder } from "expo-audio";
import { File } from "expo-file-system";
import { Platform } from "react-native";

import { openInputs } from "./expo/recordingFiles";
import type { PhoneRecorder } from "./phoneDictation";

/** What a recording is, in the flat shape the native module reads (`meetings/capture/phoneAudio/recordingFormat.ts`). */
const FORMAT = {
  extension: ".m4a",
  sampleRate: 16_000,
  numberOfChannels: 1,
  bitRate: 32_000,
  ...(Platform.OS === "android" ? { outputFormat: "mpeg4", audioEncoder: "aac" } : { outputFormat: "aac ", audioQuality: 64 }),
};
const MIME = "audio/mp4";



/** One verb at a time: a press on the heels of a Discard waits for the microphone to be given back. */
function inTurn(verbs: PhoneRecorder): PhoneRecorder {
  let last: Promise<unknown> = Promise.resolve();
  const next = <T,>(run: () => Promise<T>): Promise<T> => {
    const mine = last.then(run, run);
    last = mine.catch(() => {});
    return mine;
  };
  return { start: (onLost) => next(() => verbs.start(onLost)), finish: () => next(verbs.finish), drop: () => next(verbs.drop) };
}

export function phoneRecorder(meetingOn: () => boolean = () => false): PhoneRecorder {
  let open: { device: AudioRecorder; heard: { remove(): void }; from: number } | null = null;

  /** Stops it, gives the microphone back and answers where its file is. A meeting keeps the audio session it set. */
  async function end(): Promise<{ uri: string | null; durationMs: number } | null> {
    const was = open;
    if (was === null) return null;
    open = null;
    was.heard.remove();
    const durationMs = Date.now() - was.from;
    await was.device.stop().catch(() => {});
    const { uri } = was.device;
    const left = { uri, durationMs };
    // Still in use until `remove`: a sweep must not take words that are about to be sent.
    if (uri !== null) openInputs.add(left);
    openInputs.delete(was.device);
    was.device.release();
    if (!meetingOn()) await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    return left;
  }
  const remove = (left: { uri: string | null } | null) => {
    if (left === null || left.uri === null) return;
    try {
      new File(left.uri).delete();
    } catch {
      // Never written, or already gone.
    }
    openInputs.delete(left);
  };

  return inTurn({
    async start(onLost) {
      // One microphone: a meeting that is recording keeps it.
      if (meetingOn()) return "no-microphone";
      const had = await getRecordingPermissionsAsync();
      if (!had.granted && !(had.canAskAgain && (await requestRecordingPermissionsAsync()).granted)) return "denied";
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      const device = new AudioModule.AudioRecorder(FORMAT as never);
      const heard = device.addListener("recordingStatusUpdate", (status) => {
        if (status.hasError) onLost();
      });
      open = { device, heard, from: Date.now() };
      openInputs.add(device);
      try {
        await device.prepareToRecordAsync();
        device.record();
        open.from = Date.now();
      } catch (error) {
        remove(await end());
        throw error;
      }
      return null;
    },
    async finish() {
      const left = await end();
      if (left === null || left.uri === null) return null;
      try {
        return { base64: await new File(left.uri).base64(), mimeType: MIME, durationMs: left.durationMs };
      } finally {
        remove(left);
      }
    },
    async drop() {
      remove(await end());
    },
  });
}

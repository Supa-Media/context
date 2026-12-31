import { RecordingPresets } from "expo-audio";
import { PCM_BIT_DEPTH, PCM_CHANNELS, PCM_SAMPLE_RATE } from "../wav";

/**
 * WHAT iOS RECORDS INTO, AND WHY IT IS UNCOMPRESSED. Android has no linear-PCM
 * recorder, so it keeps `.m4a`.
 *
 * `RecordingPresets.HIGH_QUALITY` writes AAC into an MPEG-4 container, which is
 * the right choice for a file somebody keeps and the wrong one for a file
 * somebody reads while it is being written: an `.m4a` is not valid until
 * `stop()` writes its `moov` atom, so a prefix of one is not a shorter
 * recording, it is not a recording.
 *
 * That mattered the moment the rotation had to go. iOS refuses to *start* a
 * recording from the background — `AVAudioSessionErrorCodeCannotStartRecording`
 * — while letting one that is already running continue, so a recorder that
 * stops and restarts every twenty seconds hands back the one thing it is
 * allowed to keep and is refused it. Locking the phone ended the meeting on the
 * next tick. `wav.ts` carries the full argument and the citation.
 *
 * So the recorder is started once and the chunks are cut out of the file it
 * goes on writing, which needs a format whose bytes on disk are the audio so
 * far. Linear PCM in a WAVE container is that format.
 *
 * **16 kHz mono, which is smaller than it sounds and better than it looks.**
 * Uncompressed costs about 115 MB an hour against roughly 8 MB for AAC, in a
 * cache directory, for the length of one meeting. What it buys back: 16 kHz
 * mono is the transcription model's own input, so nothing resamples later, and
 * a meeting recorder that survives a lock screen is the feature.
 *
 * Nothing downstream is asked to trust these numbers — `parseWavHeader` reads
 * the format out of the file the device actually produced, because a device may
 * substitute a rate and a slice labelled with the wrong one transcribes as
 * nonsense.
 */
/**
 * **FLAT, AND THAT IS NOT A STYLE CHOICE.**
 *
 * `RecordingPresets` are nested — common fields at the top, then `ios`,
 * `android` and `web` sub-objects — and `expo-audio`'s own `useAudioRecorder`
 * flattens the right one into the common fields before constructing a
 * recorder (`createRecordingOptions` in its `utils/options`). That helper is
 * not exported, and this module has never used the hook: it constructs
 * `AudioModule.AudioRecorder` directly, because a recording has to outlive the
 * screen that started it.
 *
 * The native side decodes **one flat record** — `extension`, `sampleRate`,
 * `numberOfChannels`, `bitRate`, `outputFormat`, `audioQuality`, the
 * `linearPCM*` trio — and ignores keys it does not know. So a nested preset
 * handed straight to the constructor delivers the four common fields and
 * silently drops everything under `ios`.
 *
 * That has been true of `RecordingPresets.HIGH_QUALITY` here since this file
 * was written and cost nothing, because `.m4a` plus CoreAudio's defaults is
 * AAC anyway — which is exactly why nobody noticed. It would not be free here:
 * `outputFormat` is the field that selects linear PCM, and dropping it would
 * produce a `.wav` extension over an AAC payload, whose growing bytes are
 * unreadable in precisely the way this whole change exists to stop. The
 * recording would look right in every log and transcribe as nothing.
 *
 * So this object is written the way the native record is read.
 */
export const PCM_RECORDING_OPTIONS = Object.freeze({
  extension: ".wav",
  sampleRate: PCM_SAMPLE_RATE,
  numberOfChannels: PCM_CHANNELS,
  /*
    Meaningless for linear PCM — there is no encoder to give a budget to — and
    sent because the native record requires the field. The real size is the
    rate times the channels times the depth, which is 32 KB a second.
  */
  bitRate: PCM_SAMPLE_RATE * PCM_CHANNELS * PCM_BIT_DEPTH,
  /*
    `IOSOutputFormat.LINEARPCM`, spelled as the four-character code the native
    side turns it into rather than imported as an enum for one value that has
    been `"lpcm"` for as long as CoreAudio has existed.
  */
  outputFormat: "lpcm",
  /** `AudioQuality.MAX`, and equally decorative for an uncompressed format. */
  audioQuality: 127,
  linearPCMBitDepth: PCM_BIT_DEPTH,
  linearPCMIsBigEndian: false,
  linearPCMIsFloat: false,
  /*
    The meter. `AVAudioRecorder.averagePower` is only updated for a recorder
    that was asked for it, and nothing asked — so `useAudioLevel` answered
    `null` on every phone and the mark beside the clock drew its static
    silhouette for the length of every meeting. See `LEVEL_INTERVAL_MS`.
  */
  isMeteringEnabled: true,
});

/**
 * Android's preset, plus the one flat key that turns its meter on.
 *
 * `isMeteringEnabled` at the top level, which is where the native record reads
 * every field from — the flattening trap `PCM_RECORDING_OPTIONS` documents,
 * used deliberately this time. Nothing else about the recording changes: the
 * format fields under `android:` are ignored exactly as they always have been,
 * so this adds a meter without touching what Android records.
 */
export const ANDROID_RECORDING_OPTIONS = Object.freeze({
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
});

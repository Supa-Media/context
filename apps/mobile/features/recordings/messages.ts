/**
 * The sentences the recorder puts on the glass. A closed set, so a server's own
 * words, which can carry audio, never reach the screen. The Mac app's notices
 * are its own fixed sentences and come through as they are.
 */

export const MIC_DENIED =
  "Context needs microphone access to hear this meeting. You can still type notes.";

export const MIC_LOST =
  "The microphone is no longer available, so the rest of this meeting is typed.";

export const INTERRUPTED =
  "Something else took the microphone. Typing still works, and capture picks up when it is free.";

export const NO_TRANSCRIBER =
  "This meeting is not being transcribed. You can still type notes.";

/** One clip did not go, and it is kept. Said only while the cloud may have it later. */
export const NOT_YET = "Not transcribed yet. The audio is saved and will be sent later.";

/**
 * Somebody muted looks exactly like a transcriber that has stopped, so a long quiet stretch says it is quiet. A pause
 * between sentences does not: a line per pause teaches people to ignore the line that matters. The Mac's own words.
 */
export const NO_SPEECH =
  "No speech was heard in the last stretch of audio, so nothing was transcribed from it. Recording continues.";

/** This browser has no recorder at all. */
export const BROWSER_CANNOT = "This browser can't record meetings.";

/** A caller bug, refused loudly. */
export const NO_SESSION_ID =
  "This meeting had no id to record against, so nothing was captured. Start the meeting again.";

/**
 * One device records one meeting. A second `start()` is refused out loud
 * rather than by returning and going on minting the first meeting's chunk ids.
 */
export const ALREADY_RECORDING =
  "This device is already recording another meeting. End that one first.";

export const TAB_ONLY =
  "This browser couldn't save audio. Keep this tab open until the transcript is ready.";

/** The same trouble on a phone, which has no tab to keep open. */
export const PHONE_ONLY =
  "Some audio couldn't be saved on this phone. Keep Context open until the transcript is ready.";

/*
  ASKED FOR THE WHOLE CALL AND GIVEN HALF OF IT.

  One sentence for the three ways a browser hands back no shareable audio —
  the picker was cancelled, the source chosen has none, or nothing here can mix
  two inputs into one recording — because the person's next move is the same in
  all three and a sentence per cause is three chances to pick the wrong one.
  `recoverable: true`: the microphone half is running and the meeting is fine.
  It is the *claim* that would have been wrong, not the recording.
*/
export const SYSTEM_AUDIO_UNSHARED = "Only your voice is being recorded.";

/** The share was stopped from the browser's own bar, mid-meeting. */
export const SYSTEM_AUDIO_ENDED = "Call audio stopped. Your voice is still being recorded.";

/** Said, quietly, when the person chose to record the room with no call. */
export const CALL_AUDIO_ROOM = "Recording the room.";

/**
 * Said, quietly, when this browser was not asked for the call's audio because
 * it shared none the last two times. Not a warning: nothing was chosen wrong.
 */
export function callAudioSkipped(browser: string): string {
  return `Recording your voice only. ${browser} didn't share call audio the last two times.`;
}

/**
 * Everything a `RecorderError` from this module may say, and the whole of it.
 *
 * A closed set: a failed send must never put the error's own words on the
 * glass. An argument-too-large error that quoted its payload would put base64
 * audio on somebody's screen.
 */
export const CAPTURE_MESSAGES: readonly string[] = Object.freeze([
  MIC_DENIED,
  MIC_LOST,
  INTERRUPTED,
  NO_TRANSCRIBER,
  NOT_YET,
  NO_SPEECH,
  BROWSER_CANNOT,
  TAB_ONLY,
  PHONE_ONLY,
  NO_SESSION_ID,
  SYSTEM_AUDIO_UNSHARED,
  SYSTEM_AUDIO_ENDED,
  CALL_AUDIO_ROOM,
  ALREADY_RECORDING,
]);

/** Said on an iPhone that cannot go on recording once the app is in the background. */
export const IOS_BACKGROUND_UNAVAILABLE =
  "Recording works while Context stays open, but locking your phone will stop the audio.";

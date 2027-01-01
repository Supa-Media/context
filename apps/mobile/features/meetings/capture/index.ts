/**
 * What Meetings knows about recording: an interface and its words, never the
 * sound.
 *
 * The recorder is Context's (`features/recordings/appRecorder.ts`), offered to
 * Meetings through `../recordings.ts`. A `MeetingRecorder` emits
 * `TranscriptSegment`s and says where they came from (`transcribesAt`). What
 * Meetings is given has no way to get at the audio itself, so nothing here can
 * hold it, write it down, or attach it to a note.
 *
 * A device that cannot record gets a recorder that reports `audio: false` with
 * a reason, and the meeting is drawn as the person's own typed notes: an absent
 * capability is reported, never faked.
 *
 * `fake.ts` stands in for the recorder in tests.
 */

export { notesOnlyRecorder } from "../../recordings/notesOnly";
export type { AppRecorder as MeetingRecorder, CaptureOptions, RecorderCapability, RecorderError, RecorderState } from "../../recordings/recorder";
export { fakeRecorder, fakeSegment, type FakeRecorder } from "./fake";
export { SEGMENT_MS } from "@context/recordings/chunks";
export {
  STOP_ASKING_AFTER,
  askForCallAudioAgain,
  callAudioGivenUp,
  noteCallAudioShare,
  onCallAudioMemory,
  readCallAudioMemory,
  type CallAudioMemory,
} from "../../recordings/callAudioMemory";
export { MAC_APP_URL, browserName, onMac, onPhoneOrTablet, type BrowserName } from "../../recordings/browser";

/**
 * What the bundled apps draw on Context's own pages (`bundledApps.ts`), a paragraph for each app, as in
 * `bundledScreens.ts`. It loads as Context opens, so an app puts here only what stands on those pages or may never be
 * late: that something is recording, that something was not saved, the press that starts a recording. An app's own pages go
 * in `bundledScreens.ts`. Without the app, from `noEverywhere.ts`.
 */

export {
  BAR_ROOM, MeetingSettings, NextMeetingCard, NotSavedNotice, RecorderOnNote, RecordingPill, RedoSummary, ResumeOnNote, StartMeeting, useMeetingOnNote,
} from "@context/meetings/screens/everywhere";

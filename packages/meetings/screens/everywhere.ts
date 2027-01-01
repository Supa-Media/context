/**
 * What Meetings draws on Context's own pages: over every page, in the rail, round a note, in Settings, and to start one. The
 * host loads these as it opens, so nothing of Meetings' own pages may be reached from here.
 */
export { NotSavedNotice } from "./NotSavedNotice";
export { RecordingPill } from "./RecordingPill";
export { StartMeeting, type RecordingComputer, type StartMeetingKeys } from "./StartMeeting";
export { RecorderOnNote, ResumeOnNote, useMeetingOnNote } from "./OnNote";
export { BAR_ROOM } from "./RecorderBar";
export { RedoSummary } from "./RedoSummary";
export { NextMeetingCard } from "./NextMeetingCard";
export { MeetingSettings, type JoinChoices } from "./MeetingSettings";

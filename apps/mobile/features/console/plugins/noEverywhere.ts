/** `bundledEverywhere.ts` in a console built without the apps: nothing of theirs on any page. */
const nothing = (_props: Readonly<Record<string, unknown>>) => null;
export const MeetingSettings = nothing;
export const NextMeetingCard = nothing;
export const NotSavedNotice = nothing;
export const RecorderOnNote = nothing;
export const RecordingPill = nothing;
export const RedoSummary = nothing;
export const ResumeOnNote = nothing;
export const StartMeeting = nothing;
export const BAR_ROOM = 0;
const NOT_A_MEETING = { recording: false, says: false };
export const useMeetingOnNote = (_app: unknown, _note: unknown) => NOT_A_MEETING;

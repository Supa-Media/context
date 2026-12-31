import { MeetingNoteFrame as Today } from "./page/MeetingNoteFrame";
import { eitherRoundNote } from "./rebuiltViews";

export const MeetingNoteFrame = eitherRoundNote(Today, (views) => views.MeetingNoteFrame);

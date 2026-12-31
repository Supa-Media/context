/** The pages of Meetings the workspace views' chunk holds (`../console/files/workspaceViews.ts`), each as whoever is looking has it. */
import { MeetingsTab as TabToday } from "../console/aside/MeetingsTab";
import { MeetingPage as PageRebuilt } from "./host/MeetingPage";
import { MeetingsListScreen as ListRebuilt } from "./host/MeetingsListScreen";
import { MeetingsTab as TabRebuilt } from "./host/MeetingsTab";
import { MeetingsTable as TableRebuilt } from "./host/MeetingsTable";
import { MeetingsListScreen as ListToday } from "./MeetingsListScreen";
import { MeetingPage as PageToday } from "./page/MeetingPage";
import { eitherMeetings } from "./rebuilt";
import { MeetingsTable as TableToday } from "./table/MeetingsTable";

export const MeetingPage = eitherMeetings(PageToday, PageRebuilt);
export const MeetingsTable = eitherMeetings(TableToday, TableRebuilt);
export const MeetingsListScreen = eitherMeetings(ListToday, ListRebuilt, "visit"); // It asks for consent, and a widget's press is answered once.
export const MeetingsTab = eitherMeetings(TabToday, TabRebuilt);

/** What `rebuiltViews.tsx` draws in the first load's places, once this is here. */
export { MeetingFlowHost } from "./host/MeetingFlowHost";
export { MeetingNoteFrame } from "./host/MeetingNoteFrame";
export { MeetingsPanel } from "./host/MeetingsPanel";
export { NextUp } from "./host/NextUp";
export { RedoSummary } from "./host/RedoSummary";

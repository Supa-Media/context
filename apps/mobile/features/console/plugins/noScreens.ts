/** `bundledScreens.ts` in a console built without the apps (`noApps.ts`): a folder's rows as its notes say them, and nothing drawn beside them. */
import { baseName, type FolderAppItems, type FolderAppViews } from "@context/sdk/folder";

const nothing = () => null;
const NO_PAGE = { listed: [], listedKnown: true, byPlace: false, placesKnown: true };
const NO_PLACES = {};
const NONE_HELD: ReadonlySet<string> = new Set();

const items: Omit<FolderAppItems, "Checks"> = {
  isItem: () => false,
  nameOf: (item) => baseName(item.path),
  openWork: () => null,
};
const views: FolderAppViews = {
  page: {
    usePage: () => NO_PAGE,
    notes: (_folder, notes) => notes,
    rows: ({ items }) => items,
    useRows: (items) => ({ items, known: true, held: NONE_HELD }),
    usePlaces: () => NO_PLACES,
  },
  board: {
    loops: [],
    inLoop: () => true,
    keeps: () => undefined,
    lanes: () => [],
    dropFor: () => () => {},
    newName: "Untitled",
    useCard: nothing,
    CardSteps: nothing,
  },
  widths: { list: 0, panel: 0, narrow: 0 },
  List: nothing,
  Places: nothing,
  PlacesHead: nothing,
  panel: { Health: nothing, Steps: nothing, Links: nothing },
};
const Checks: FolderAppItems["Checks"] = nothing;
export const folderScreens = { Checks, items, rebuilt: views, views };

/** Takes whatever the app's page would, and draws none of it. */
const noPage = (_props: Readonly<Record<string, unknown>>) => null;
const NOT_A_MEETING = { recording: false, says: false };
export const meetingScreens = () => ({
  AllMeetings: noPage, MeetingPage: noPage, MeetingSettings: noPage, MeetingsTab: noPage, NextMeetingCard: noPage, PhoneMeetings: noPage, StartMeeting: noPage,
  RecorderOnNote: noPage, RedoSummary: noPage, ResumeOnNote: noPage, BAR_ROOM: 0, useMeetingOnNote: (_app: unknown, _note: unknown) => NOT_A_MEETING,
});

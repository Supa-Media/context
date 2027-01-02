import { useRouter } from "expo-router";
import { MEETINGS_ROUTE, meetingHref } from "../../../meetings/route";
import { UNTITLED_MEETING } from "../../../meetings/session";
import { useMeetingsSnapshot } from "../../../meetings/useMeetings";
import { Page } from "@context/sdk/page";
import { useCallback, useMemo, type ReactNode } from "react";
import type { ConsoleData, selectedContext } from "../../types";
import type { FileBrowser } from "../../files/browser";
import { useMeetingsOn } from "../../plugins/meetingsOn";
import { placeLine } from "../../storage/macHost";
import { contextFootLine, footNeedsSaying } from "../../files/contextFoot";
import { preloadFronts } from "../../files/folderPage/pageCache";
import { parentPath } from "../../files/paths";
import { requestSyncSheet } from "../../files/syncSheetRequest";
import { entryAt, findEntry } from "../../files/tree";
import { atName } from "../../format";
import type { HoldPoint } from "../../home/homeRows";
import type { HomeView } from "../../home/homeView";
import type { InboxActivity } from "../../home/inboxModel";
import { homeNeeds } from "../../home/homeNeeds";
import { PhoneHome, PhoneInbox } from "../../home/HomeViewsEntry";
import { PhoneNotes } from "../../phoneShell/PhoneNotes";
import { usePhoneShell } from "../../phoneShell/PhoneShellContext";
import type { HomeSource } from "../../home/useHomeSource";
import { ownPersonalContext } from "../../identity";
import { downloadedLine } from "../../../offline/downloadSummary";
import { useDownloadRows, useSteadyDownloadRow } from "../../files/Downloads";
import type { FolderListingState } from "./useFolderListing";

/** Filed today before `activity.md` has answered: nothing, one array so Inbox does not redraw. */
const NO_ENTRIES: readonly InboxActivity[] = [];

export interface PhoneTopPageProps {
  data: ConsoleData;
  files: FileBrowser;
  current: ReturnType<typeof selectedContext>;
  contextLabel: string;
  /** This person's pins and opens. */
  places: FolderListingState["places"];
  /** Every note and folder in this workspace (`useHomeSource`). */
  homeSource: HomeSource;
  folderLists: FolderListingState["folderLists"];
  openFolderActions: FolderListingState["openFolderActions"];
  folderMenuFor: FolderListingState["folderMenuFor"];
  setFolderDialog: FolderListingState["setFolderDialog"];
  /** The page is kept while the selection is read, which one of its rows says (`BrowseDocument`). */
  holding: boolean;
  /** Inbox, the first page, or Folders. A visitor on the homepage has no Inbox: theirs is the workspace's own. */
  view: HomeView;
  /** The line at the foot of the workspace's own page, for the one view that has a foot. */
  foot?: ReturnType<typeof contextFootLine>;
}

/**
 * The phone's Home (2026-09-30, Apple Notes style): the workspace's own page at
 * compact, in place of the root folder listing it used to be. Pinned, You open
 * most, Recent and All folders (`home/PhoneHome.tsx`), and Inbox before it
 * (`home/PhoneInbox.tsx`). A pointer layout keeps the listing: its tree is on
 * the screen beside it.
 *
 * A component of its own because a phone draws it in two places: as the page,
 * and under the page a finger is swiping away (`EdgeSwipeHome`).
 */
export function PhoneTopPage({
  data, files, current, contextLabel, places, homeSource, folderLists, openFolderActions, folderMenuFor, setFolderDialog, holding, view, foot,
}: PhoneTopPageProps): ReactNode {
  const landing = entryAt(files.listings, "");
  const ownSlug = ownPersonalContext(data.contexts)?.slug ?? null;
  const isMe = useCallback((by: string) => ownSlug !== null && by === `@${ownSlug}`, [ownSlug]);
  const rowHold =
    data.visitor === undefined
      ? (path: string, at: HoldPoint) => {
          // The row's own menu, as a hold on a folder page's row opens it. A row whose
          // folder this device has not listed yet has no entry to build one from.
          const entry = findEntry(files.listings, path);
          if (entry != null) folderMenuFor(parentPath(path)).onRow(entry, at);
        }
      : undefined;
  // How much of this workspace is on the device, under the Notes title (2026-10-18).
  const downloadRows = useDownloadRows(data.contexts);
  const downloadRow = useSteadyDownloadRow(downloadRows.find((row) => row.workspaceId === data.selectedContextId));
  const entryOf = useCallback((path: string) => findEntry(files.listings, path), [files.listings]);
  const { bulk } = useMemo(() => folderMenuFor(""), [folderMenuFor]);
  const shell = usePhoneShell();
  const router = useRouter();
  const meetingsOn = useMeetingsOn(data);
  const { live } = useMeetingsSnapshot();
  // One picked back up is its own note, already on the list.
  const recording = live === null || live.continues !== undefined ? null : { title: live.session.title === UNTITLED_MEETING ? "New meeting" : live.session.title, paused: live.session.state === "paused", onOpen: () => router.push(meetingHref(live.session.id)) };
  // The phone's tabs have their own Notes: names and times, by day.
  if (shell !== null && data.visitor === undefined) {
    return (
      <Page name="home" of={`${data.selectedContextId ?? ""} ${current?.role ?? ""}`} needs={homeNeeds(places, current?.hosting === "local" ? undefined : data.activity, homeSource)} words="Opening Home">
        {({ places: { pins, recents }, entries, source }) => (
      <PhoneNotes
        source={source}
        pins={pins}
        recents={recents}
        entries={entries}
        isMe={isMe}
        ready={(data.activity?.loaded ?? true) && (files.onAMac === true ? source.undated === true : source.notes.length > 0 || landing !== null)}
        opening={holding ? files.selectedPath : null}
        onOpen={files.select}
        onShownNotes={files.prefetchShown}
        entryOf={entryOf}
        bulk={bulk}
        onMeetings={meetingsOn ? () => router.push(MEETINGS_ROUTE) : undefined}
        onRecord={live === null ? shell.recordMeeting : undefined}
        // A shared workspace's own are some of them: that page lists the person's own as well.
        countMeetings={current?.kind !== "shared"}
        recording={recording}
        place={current?.hosting === "local" ? placeLine(current, files.onThisMac === true, data.macHost) : undefined}
      />
        )}
      </Page>
    );
  }
  if (data.visitor === undefined && view === "inbox") {
    return (
      <PhoneInbox
        downloaded={downloadedLine(downloadRow)}
        downloading={downloadRow?.state === "downloading"}
        ledeSource={folderLists}
        onDownloads={requestSyncSheet}
        source={homeSource}
        pins={places.pins}
        recents={places.recents}
        opened={places.opened}
        entries={data.activity?.entries ?? NO_ENTRIES}
        isMe={isMe}
        onOpen={files.select}
        // Drawn at once on opening, from the phone's copy; grey rows until the edits are known.
        ready={(data.activity?.loaded ?? true) && (homeSource.notes.length > 0 || landing !== null)}
        onActions={(at) => void openFolderActions("", at)}
        onHold={rowHold}
        iconOf={files.iconOf}
        opening={holding ? files.selectedPath : null}
        onPreload={(folders) => preloadFronts(folderLists, folders)}
        onShownNotes={files.prefetchShown}
      />
    );
  }
  return (
    <PhoneHome
      title={current?.displayName ?? contextLabel}
      source={homeSource}
      pins={places.pins}
      opened={places.opened}
      recents={data.visitor === undefined ? places.recents : null}
      onShown={places.refresh}
      onOpen={files.select}
      onNewFolder={files.canEdit ? () => setFolderDialog({ kind: "newFolder", folder: "" }) : undefined}
      onHold={rowHold}
      iconOf={files.iconOf}
      onAddFolder={files.canEdit ? () => setFolderDialog({ kind: "addFolder" }) : undefined}
      handle={current?.slug == null ? undefined : atName(current.slug)}
      foot={
        foot !== undefined && footNeedsSaying({ storage: data.files.onAMac === true ? undefined : data.storage, noteLimit: data.noteLimit })
          ? foot
          : undefined
      }
      opening={holding ? files.selectedPath : null}
      onPreload={(folders) => preloadFronts(folderLists, folders)}
      onShownNotes={files.prefetchShown}
    />
  );
}

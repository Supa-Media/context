import type { ReactNode } from "react";
import { useRouter } from "expo-router";
import { MeetingPage, MeetingsTable } from "../../meetings/MeetingViewsEntry";
import { MEETINGS_ALL } from "../../meetings/route";
import { handPlaceBack } from "../../meetings/page/keepsPlace";
import type { FileBrowser } from "../files/browser";
import { noteHref } from "../nav";
import { showNote, useMeetingRoute } from "./MeetingRouteContext";

/** The meeting's page, or the table of meetings, where a note would be; `null` when neither is open. */
export function useMeetingSlot(files: Pick<FileBrowser, "select" | "selectedPath">, here: string | undefined): ReactNode {
  const route = useMeetingRoute();
  const router = useRouter();
  if (route === undefined || route.at === null) return null;
  // A note in the workspace on screen opens as the tree opens one; any other is at its own address.
  const elsewhere = (slug: string | null) => slug === null || slug.replace(/^@/, "") !== here?.replace(/^@/, "");
  const openNoteBy = (go: "push" | "replace") => (href: string, path: string, slug: string | null) => {
    if (elsewhere(slug)) return router[go](href as never);
    route.closeMeeting();
    showNote(files, path);
  };
  const openFolder = (path: string, slug: string | null) => {
    if (slug !== null && elsewhere(slug)) return router.push(noteHref(slug, path) as never);
    route.closeMeeting();
    showNote(files, path);
  };
  const close = () => {
    handPlaceBack();
    route.closeMeeting();
  };
  return route.at === MEETINGS_ALL ? (
    <MeetingsTable wide from={route.from} onOpenMeeting={route.openMeeting} onOpenNote={openNoteBy("push")} onNewMeeting={route.onNewMeeting} onClose={close} />
  ) : (
    // In the page's place: it goes to its note by itself, so Back to it would only go there again.
    <MeetingPage key={route.at} meetingId={route.at} wide onBack={close} onNote={openNoteBy("replace")} onFolder={openFolder} />
  );
}

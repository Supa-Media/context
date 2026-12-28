import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ConsoleRouter } from "../layout/types";
import { MEETINGS_ALL, MEETINGS_ROUTE, meetingHref } from "../../meetings/route";
import type { PastWorkspace } from "../../meetings/usePastMeetings";
import { useMeetingName } from "../../meetings/useMeetings";
import type { ConsoleData } from "../types";
import { ownPersonalContext } from "../identity";

/**
 * A meeting, and the table of them, where a note would be.
 *
 * On a computer a meeting is worked in on the note page with the files still
 * beside it (Dev, 2026-12-27), so it is one more page of the document slot, at
 * `?meeting=<id>`, and the table is `?meeting=all`. A phone has pages of its
 * own for both (`/meetings`), and an address made on a computer goes there.
 */
export interface MeetingRoute {
  /** The meeting's id, `"all"` for the table, or nothing. */
  at: string | null;
  /** What its tab says: the meeting's name, or "Meetings" over the table. */
  label: string | null;
  openMeeting(id: string): void;
  openAll(): void;
  closeMeeting(): void;
  /** The workspaces whose meetings the table lists; `null` where there is no server to ask. */
  from: readonly PastWorkspace[] | null;
  /** Start one, from the table; `null` where nothing can record. */
  onNewMeeting: (() => void) | null;
}

/** What can be drawn over the note, taken off the address. */
export const NOTHING_OVER = { meeting: undefined, map: undefined, trash: undefined, settings: undefined, vault: undefined, mail: undefined, org: undefined } as const;

/**
 * Show the note at `path`. The one already open is only uncovered: opening it
 * again reads it again, over words typed a moment ago.
 */
export function showNote(files: { selectedPath: string | null; select(path: string): unknown }, path: string): void {
  if (files.selectedPath !== path) files.select(path);
}

/** One page in the document slot at a time: opening a meeting closes the map, the trash and the rest. */
export function routeMeeting(router: Pick<ConsoleRouter, "setParams">, at: string | null): Pick<MeetingRoute, "at" | "openMeeting" | "openAll" | "closeMeeting"> {
  const openMeeting = (id: string) => router.setParams({ ...NOTHING_OVER, meeting: id });
  return { at, openMeeting, openAll: () => openMeeting(MEETINGS_ALL), closeMeeting: () => router.setParams({ meeting: undefined }) };
}

/**
 * A tab's ×, and ⌘W. Over a meeting the tab on screen is named for the meeting,
 * so closing it closes that, and the note behind it keeps its tab.
 */
export function tabCloser(route: Pick<MeetingRoute, "at" | "closeMeeting">, activePath: string | null, closeTab: (path: string) => void): (path: string) => void {
  return (path) => (route.at !== null && path === activePath ? route.closeMeeting() : closeTab(path));
}

/**
 * Whose meetings are listed: the person's own workspace, where meetings are
 * filed unless somebody chose otherwise, and the workspace they are in, so a
 * meeting filed into a shared one is listed while you are in it.
 */
export function meetingWorkspaces(data: Pick<ConsoleData, "demo" | "contexts" | "selectedContextId">): PastWorkspace[] | null {
  if (data.demo) return null;
  const all = [ownPersonalContext(data.contexts), data.contexts.find((context) => context.id === data.selectedContextId)];
  return all
    .filter((context): context is NonNullable<typeof context> => context != null)
    .filter((context, i, list) => list.findIndex((other) => other.id === context.id) === i)
    .map((context) => ({ id: context.id, slug: context.slug }));
}

/** Handed down from the console layout, for the map's reason (`MapRouteContext`): the panel, the title bar and the document slot all move it. */
const MeetingRouteContext = createContext<MeetingRoute | undefined>(undefined);

export const MeetingRouteProvider = MeetingRouteContext.Provider;

export function useMeetingRoute(): MeetingRoute | undefined {
  return useContext(MeetingRouteContext);
}

/**
 * The route the layout provides. Choosing a note or folder leaves it, as it
 * leaves the map.
 *
 * The homepage's visitor records too and has no address to put a meeting in,
 * so theirs is kept here instead (`addressed: false`).
 */
export function useConsoleMeetingRoute(
  router: ConsoleRouter,
  asked: string | null,
  { addressed, phone, selectedPath }: { addressed: boolean; phone: boolean; selectedPath: string | null },
): Pick<MeetingRoute, "at" | "label" | "openMeeting" | "openAll" | "closeMeeting"> {
  const [held, setHeld] = useState<string | null>(null);
  const at = phone ? null : addressed ? asked : held;
  const name = useMeetingName(at);
  const label = at === null ? null : at === MEETINGS_ALL ? "Meetings" : (name ?? "Meeting");
  const route = useMemo(
    () => ({ label, ...(addressed ? routeMeeting(router, at) : { at, openMeeting: setHeld, openAll: () => setHeld(MEETINGS_ALL), closeMeeting: () => setHeld(null) }) }),
    [addressed, router, at, label],
  );
  const onPhone = phone && addressed ? asked : null;
  useEffect(() => {
    if (onPhone !== null) router.replace(onPhone === MEETINGS_ALL ? MEETINGS_ROUTE : meetingHref(onPhone));
  }, [onPhone, router]);
  const last = useRef(selectedPath);
  // An address opened cold has nothing selected yet, and the note that arrives behind the meeting was chosen by nobody.
  const cold = useRef(at !== null && selectedPath === null);
  const close = route.closeMeeting;
  useEffect(() => {
    const changed = last.current !== selectedPath;
    last.current = selectedPath;
    if (!changed) return;
    const arriving = cold.current;
    cold.current = false;
    if (!arriving && at !== null && selectedPath !== null) close();
  }, [selectedPath, at, close]);
  return route;
}

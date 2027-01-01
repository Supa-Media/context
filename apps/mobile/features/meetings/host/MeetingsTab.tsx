import { useRef } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { useFrame } from "../../app/AppFrame";
import { useMeetingRoute } from "../../console/meetingPage/MeetingRouteContext";
import { noteHref } from "../../console/nav";
import { meetingScreens } from "../../console/plugins/bundledScreens";
import { meetingsApp } from "../meetingsApp";
import { handPlaceBack, useKeysKeepPlace } from "../page/keepsPlace";
import type { CalendarEvent } from "../protocol";
import { useScheduledMeetings } from "../scheduled";
import { computerBrowser, hearSound, openMacApp } from "../screensHost";
import { useMeetingShown } from "../shownMeeting";
import type { PastWorkspace } from "../usePastMeetings";
import { useMeetingsAnswer } from "./useMeetingsAnswer";
import { usePastNotes } from "./usePastNotes";

/** The one meeting that can be carried on, and the note it is, which is the row its button is on. */
export interface ResumeHere {
  readonly path: string;
  readonly slug: string | null;
  readonly onResume: () => void;
}

/** Context's part of the Meetings tab: what it lists, what each press opens, and the page it may be lying over. */
export function MeetingsTab({ onOpenNote, onJoin = null, pastFrom = null, onNewMeeting = null, resume = null }: {
  /** `null` on the demo console and the fixtures, where no real note is behind a row. */
  onOpenNote: ((href: string, path: string) => void) | null;
  /** Join and take notes, for today's meetings on the calendar. `null` where there is none. */
  onJoin?: ((meeting: CalendarEvent) => void) | null;
  /** The workspaces whose meeting notes are listed; `null`, without an account, lists this device's recordings alone. */
  pastFrom?: readonly PastWorkspace[] | null;
  /** Start a meeting, from the top of the list; `null` hides it. */
  onNewMeeting?: (() => void) | null;
  /** Carry on a meeting that just stopped, from its own row (`resumeRowFor`); `null` for none. */
  resume?: ResumeHere | null;
}) {
  const [notes, readsNotes] = usePastNotes(pastFrom);
  const { MeetingsTab: Tab } = meetingScreens();
  const router = useRouter();
  const route = useMeetingRoute();
  const beside = useMeetingShown();
  const today = useScheduledMeetings();
  const { regions, closeOverlays } = useFrame();
  const frame = useRef<View | null>(null);
  useKeysKeepPlace(frame, useMeetingsAnswer((state) => state.live() === null));
  /** Between a phone and a wide window the panel lies over the page, and what it opens would open underneath. */
  const uncover = () => {
    if (regions?.aside !== "overlay") return;
    handPlaceBack();
    closeOverlays();
  };
  const uncovers = <What,>(open: ((what: What) => void) | null) =>
    open === null ? null : (what: What) => {
      uncover();
      open(what);
    };
  /** For a press that says nothing else, so the press itself is not handed on. */
  const opens = (open: (() => void) | null) =>
    open === null ? null : () => {
      uncover();
      open();
    };
  return (
    <View ref={frame} style={styles.frame}>
      <Tab
        app={meetingsApp}
        notes={notes}
        today={{ meetings: today.meetings, reconnect: today.reconnect, unanswered: today.unanswered ?? [], unavailable: today.unavailable === true }}
        beside={beside}
        resume={resume === null ? null : { note: { workspace: resume.slug ?? "", path: resume.path }, onResume: opens(resume.onResume)! }}
        hear={hearSound}
        browser={computerBrowser()}
        onMacApp={openMacApp}
        // Over the page that is open, which keeps its place. The demo has no calendars to sign in to.
        onReconnect={pastFrom === null ? null : opens(() => router.setParams({ settings: "integrations" }))}
        onNew={opens(onNewMeeting)}
        onJoin={uncovers(onJoin)}
        onAll={route === undefined || pastFrom === null ? null : opens(route.openAll)}
        onNote={onOpenNote === null ? null : uncovers((note: { workspace: string; path: string }) => onOpenNote(noteHref(note.workspace, note.path), note.path))}
        onMeeting={uncovers((id: string) => route?.openMeeting(id))!}
      />
      {readsNotes}
    </View>
  );
}

const styles = StyleSheet.create({ frame: { flex: 1, minHeight: 0 } });

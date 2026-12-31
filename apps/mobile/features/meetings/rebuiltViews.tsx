/**
 * The rebuilt parts of Meetings that stand in the first load (the note's frame, Redo summary, Settings, the next meeting's
 * card and the way to start one), taken from the workspace views' chunk so that nobody downloads both versions as the
 * page opens. Until that chunk is here, today's version is drawn and answers every press.
 */

import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { Keyboard, Platform } from "react-native";

import { loadWorkspaceViews } from "../console/files/prefetchWorkspaceViews";
import { workspaceViewsNow } from "../console/files/workspaceViewsNow";
import type { FlowKeys } from "./host/MeetingFlowHost";
import { useRebuiltMeetings, type Page } from "./rebuilt";
import { useMeetingFlow, type MeetingFlow, type MeetingFlowInput } from "./useMeetingFlow";

type Views = typeof import("./eitherViews");

const viewsNow = (): Views | null =>
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? (workspaceViewsNow()?.meetingViews ?? null)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require("./eitherViews") as Views);

/** The rebuilt parts where this person has them and they have arrived, else null. */
export function useRebuiltViews(): Views | null {
  const on = useRebuiltMeetings();
  const [, arrived] = useState(false);
  const views = on ? viewsNow() : null;
  const waiting = on && views === null;
  useEffect(() => {
    if (!waiting) return;
    let here = true;
    // A chunk that never comes leaves today's version, which works.
    loadWorkspaceViews?.().then(() => here && arrived(true), () => {});
    return () => void (here = false);
  }, [waiting]);
  return views;
}

/** One part, drawn by its rebuilt version once that is here and by today's until then. */
export function eitherPart<P extends object>(Today: Page<P>, rebuilt: (views: Views) => Page<P>): Page<P> {
  return function EitherPart(props: P) {
    const views = useRebuiltViews();
    const Drawn = views === null ? Today : rebuilt(views);
    return <Drawn {...props} />;
  };
}

/** Somebody has the keyboard in something they are writing. */
function writing(): boolean {
  if (Platform.OS !== "web") return Keyboard.isVisible();
  const at = typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);
  return at !== null && (at.isContentEditable || at.tagName === "INPUT" || at.tagName === "TEXTAREA");
}

type Frame = ComponentProps<Views["MeetingNoteFrame"]>;

/**
 * `eitherPart` for what stands round the note editor. Another version there mounts the editor again and loses the caret,
 * so an answer that comes once the note is open waits for the next note, and for nobody to be writing.
 */
export function eitherRoundNote(Today: Page<Frame>, rebuilt: (views: Views) => Page<Frame>): Page<Frame> {
  return function EitherRoundNote(props: Frame) {
    const views = useRebuiltViews();
    const now = views === null ? Today : rebuilt(views);
    const { note } = props;
    const here = note === null ? null : `${note.contextSlug}/${note.path}`;
    const [open, setOpen] = useState({ here, drawn: now });
    const moved = here !== open.here;
    const Drawn = here === null || (moved && !writing()) ? now : open.drawn;
    if (moved || Drawn !== open.drawn) setOpen({ here, drawn: Drawn });
    return <Drawn {...props} />;
  };
}

/** Starting a meeting. The version not in use is given no press, and its question is never drawn. */
export function useEitherMeetingFlow(input: Pick<MeetingFlowInput, "contexts" | "destination" | "onClaimName" | "onStarted" | "visitor">): MeetingFlow {
  const today = useMeetingFlow(input);
  const views = useRebuiltViews();
  const keys = useRef<FlowKeys>(null);
  const { startMeetingFlow: start, joinMeetingFlow: join } = today;
  const startMeetingFlow = useCallback(() => (keys.current?.startMeetingFlow ?? start)(), [start]);
  const joinMeetingFlow = useCallback<MeetingFlow["joinMeetingFlow"]>((...meeting) => (keys.current?.joinMeetingFlow ?? join)(...meeting), [join]);
  return { startMeetingFlow, joinMeetingFlow, sheet: views === null ? today.sheet : <views.MeetingFlowHost keys={keys} {...input} /> };
}

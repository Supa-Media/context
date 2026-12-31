/**
 * One page of Meetings, drawn by its rebuilt version for whoever has the switch and by today's for everybody else. Both
 * read the one recorder, and only one of them is ever drawn, so a recording never has two pages working it.
 * Today's versions and the switch go once everybody has the rebuilt ones (SUPA-543).
 */

import { useState, type ReactNode } from "react";
import { Keyboard, Platform, TextInput } from "react-native";

import { useFlagOnceKnown, useFlagOrDefaultWhereConnected } from "../flags/useFlag";

export const REBUILT_MEETINGS_FLAG = "meetings.rebuilt-pages";

/** For a fixture or a test: which version is drawn, whatever the switch says. */
export const rebuiltMeetings: { forced: boolean | null } = { forced: null };

export function useRebuiltMeetings(): boolean {
  const on = useFlagOrDefaultWhereConnected(REBUILT_MEETINGS_FLAG);
  // Read as it is first drawn where the answer is already here, so a page opened later never starts as today's.
  const known = useFlagOnceKnown(REBUILT_MEETINGS_FLAG) === true;
  return rebuiltMeetings.forced ?? (known || on);
}

export type Page<P> = (props: P) => ReactNode;

/** Somebody has the keyboard in something they are writing. */
function writing(): boolean {
  // A keyboard of its own, beside a tablet, brings none up on the screen.
  if (Platform.OS !== "web") return Keyboard.isVisible() || TextInput.State.currentlyFocusedInput() !== null;
  const at = typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);
  return at !== null && (at.isContentEditable || at.tagName === "INPUT" || at.tagName === "TEXTAREA");
}

/**
 * The version to draw: `now`, except that another version mounts the page again, so it waits until nobody is writing.
 * With `place`, it also waits for the next place, as the note's editor would lose more than its caret.
 */
export function useHeldWhileWriting<P>(now: Page<P>, place: string | null = null): Page<P> {
  const [held, setHeld] = useState({ place, drawn: now });
  const moved = place !== held.place;
  const drawn = now !== held.drawn && (place === null || moved) && !writing() ? now : held.drawn;
  if (moved || drawn !== held.drawn) setHeld({ place, drawn });
  return drawn;
}

/** With `visit`, the version it opened with stays until it is closed, for a page that asks something of its own. */
export function eitherMeetings<P extends object>(Today: Page<P>, Rebuilt: Page<P>, visit?: "visit"): Page<P> {
  return function EitherMeetings(props: P) {
    const Drawn = useHeldWhileWriting(useRebuiltMeetings() ? Rebuilt : Today, visit);
    return <Drawn {...props} />;
  };
}

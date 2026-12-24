import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import { useFlagOnceKnown } from "../../flags/useFlag";
import type { Side } from "./dragTrackContract";
import type { PhoneShellApi, ToolsPane } from "./PhoneShellContext";

/** The flag that draws the phone shell in place of today's phone (`flags.cjs`). */
export const PHONE_SHELL_FLAG = "app.phone-shell";

/** For the review fixture, which has no control plane to ask for flags. */
export const PhoneShellForced = createContext(false);

export interface PhoneShellState extends PhoneShellApi {
  on: boolean;
  side: Side;
  setSide: (side: Side) => void;
  pane: ToolsPane;
  setPane: (pane: ToolsPane) => void;
  /** The You tab, which lies over the console and is no page of its own. */
  you: boolean;
  setYou: (you: boolean) => void;
  /** Begins a message while Mail's list is on screen, and `null` while it is not. */
  mailNew: ((kind: "message" | "group") => void) | null;
}

/**
 * The browser only, for now. The app's half of the swipes (`DragTrack.tsx`, `PushedPage.tsx`) is written and has not
 * been run on a phone, and a flag that could leave the app unusable for everyone it is on for is not one to turn on
 * unseen. Tried on a device, this becomes `true` and goes.
 */
const HERE = Platform.OS === "web";

const REMEMBERED = "context.phoneShell";

/**
 * Whether this device drew the shell last time. Read only until the flag answers, so a phone that has it does not
 * open on the old screens and swap; it is a drawing choice, never permission for anything.
 */
function remembered(): boolean {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage?.getItem(REMEMBERED) === "1";
  } catch {
    return false;
  }
}

function remember(on: boolean): void {
  try {
    const kept = (globalThis as { localStorage?: Storage }).localStorage;
    if (on) kept?.setItem(REMEMBERED, "1");
    else kept?.removeItem(REMEMBERED);
  } catch {
    // Storage is off: the next launch waits for the flag.
  }
}

export function usePhoneShellState({ phone, signedIn, page }: { phone: boolean; signedIn: boolean; page: string }): PhoneShellState {
  const forced = useContext(PhoneShellForced);
  const known = useFlagOnceKnown(PHONE_SHELL_FLAG);
  const on = HERE && phone && (forced || (signedIn && (known ?? remembered())));
  useEffect(() => {
    if (known !== undefined && signedIn) remember(known);
  }, [known, signedIn]);

  const [side, setSide] = useState<Side>("page");
  const [pane, setPane] = useState<ToolsPane>("tex");
  const [you, setYou] = useState(false);
  const [mailNew, setMailNew] = useState<PhoneShellState["mailNew"]>(null);
  // Another page is on screen: whatever was open over the last one is put away.
  useEffect(() => setSide("page"), [page]);
  const openFiles = useCallback(() => setSide("left"), []);
  const openTools = useCallback((next?: ToolsPane) => {
    if (next !== undefined) setPane(next);
    setSide("right");
  }, []);
  // A function in state is called when it is set, so it goes in wrapped.
  const setMailList = useCallback((onNew: PhoneShellState["mailNew"]) => setMailNew(() => onNew), []);
  return useMemo(() => ({ on, side, setSide, pane, setPane, you: on && you, setYou, mailNew, openFiles, openTools, setMailList }), [on, side, pane, you, mailNew, openFiles, openTools, setMailList]);
}

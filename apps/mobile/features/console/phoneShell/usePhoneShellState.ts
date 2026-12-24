import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import type { Side } from "./dragTrackContract";
import type { PhoneShellApi, ToolsPane } from "./PhoneShellContext";

/** For the review fixture's own screen (`?screen=phone-shell`); see `HELD`. */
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
 * been run on a phone, and a layout that could leave the app unusable is not one to turn on unseen. Tried on a device,
 * this becomes `true` and goes.
 */
const HERE = Platform.OS === "web";

/**
 * Where the shell is held back to its own screen: a fixture build (`EXPO_PUBLIC_E2E_FIXTURE`) and a test run
 * (`jest.setup.js` sets `EXPO_PUBLIC_PHONE_SHELL` to `off`). Their other screens are what the specs and suites of the
 * phone before this one drive, and that phone is still what the apps, a visitor and the demo get.
 */
const HELD = process.env.EXPO_PUBLIC_E2E_FIXTURE === "1" || process.env.EXPO_PUBLIC_PHONE_SHELL === "off";

export function usePhoneShellState({ phone, signedIn, page }: { phone: boolean; signedIn: boolean; page: string }): PhoneShellState {
  const forced = useContext(PhoneShellForced);
  // No flag: only staff use Context on a phone, so there is nobody to keep it from (Dev2, 2026-12-24).
  const on = HERE && phone && (forced || (signedIn && !HELD));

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

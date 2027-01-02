import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { PageMemory } from "@context/sdk/page";
import { sessionPageMemory } from "../../sdk/pageMemory";
import type { Side } from "./dragTrackContract";
import type { PhoneShellApi, ToolsPane, WorkPage } from "./PhoneShellContext";

/** For the review fixture's own screen (`?screen=phone-shell`); see `HELD`. */
export const PhoneShellForced = createContext(false);

export interface PhoneShellState extends Omit<PhoneShellApi, "search" | "work"> {
  on: boolean;
  side: Side;
  setSide: (side: Side) => void;
  pane: ToolsPane;
  setPane: (pane: ToolsPane) => void;
  /** Profile: the tab that lies over the console and is no page of its own. */
  over: "you" | null;
  setOver: (over: "you" | null) => void;
  /** Puts Profile away once the page under it has changed and drawn, so the one it was over is not seen again on the way. */
  awayWithPage: () => void;
  /** What the pages were last drawn from (`<Page>`). */
  pages: PageMemory;
  /** Begins a message while Mail's list is on screen, and `null` while it is not. */
  mailNew: ((kind: "message" | "group") => void) | null;
}

/** The longest Profile waits for the page under it: a little past when the page before gives way (`STAY_MS`). */
const AWAY_MS = 1_200;

/**
 * Where the shell is held back to its own screen: a fixture build (`EXPO_PUBLIC_E2E_FIXTURE`) and a test run
 * (`jest.setup.js` sets `EXPO_PUBLIC_PHONE_SHELL` to `off`). Their other screens are what the specs and suites of the
 * phone before this one drive, and that phone is still what a visitor and the demo get.
 */
const HELD = process.env.EXPO_PUBLIC_E2E_FIXTURE === "1" || process.env.EXPO_PUBLIC_PHONE_SHELL === "off";

export function usePhoneShellState({ phone, signedIn, page }: { phone: boolean; signedIn: boolean; page: string }): PhoneShellState {
  const forced = useContext(PhoneShellForced);
  // No flag: only staff use Context on a phone, so there is nobody to keep it from (Dev2, 2026-12-24).
  const on = phone && (forced || (signedIn && !HELD));

  const [side, setSide] = useState<Side>("page");
  const [pane, setPane] = useState<ToolsPane>("tex");
  const [over, setOverNow] = useState<PhoneShellState["over"]>(null);
  const [selecting, setSelecting] = useState(false);
  const [workPage, setWorkPage] = useState<WorkPage | null>(null);
  const [mailNew, setMailNew] = useState<PhoneShellState["mailNew"]>(null);
  const [{ memory: pages, stop }] = useState(sessionPageMemory);
  useEffect(() => stop, [stop]);
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const setOver = useCallback((next: PhoneShellState["over"]) => {
    clearTimeout(leaving.current);
    leaving.current = undefined;
    setOverNow(next);
  }, []);
  const awayWithPage = useCallback(() => {
    clearTimeout(leaving.current);
    leaving.current = setTimeout(() => setOver(null), AWAY_MS);
  }, [setOver]);
  useEffect(() => () => clearTimeout(leaving.current), []);
  // Another page is on screen: whatever was open over the last one is put away.
  useEffect(() => {
    setSide("page");
    setSelecting(false);
    if (leaving.current === undefined) return undefined;
    return pages.whenDrawn(() => {
      if (leaving.current !== undefined) setOver(null);
    });
  }, [page, pages, setOver]);
  const openFiles = useCallback(() => setSide("left"), []);
  const openTools = useCallback((next?: ToolsPane) => {
    if (next !== undefined) setPane(next);
    setSide("right");
  }, []);
  // A function in state is called when it is set, so it goes in wrapped.
  const setMailList = useCallback((onNew: PhoneShellState["mailNew"]) => setMailNew(() => onNew), []);
  return useMemo(() => ({ on, side, setSide, pane, setPane, over: on ? over : null, setOver, awayWithPage, pages, selecting, setSelecting, mailNew, workPage, setWorkPage, openFiles, openTools, setMailList }), [on, side, pane, over, selecting, mailNew, workPage, setOver, awayWithPage, pages, openFiles, openTools, setMailList]);
}

import { createContext, useContext, useLayoutEffect, useRef } from "react";

/** The tools beside an open note. */
export type ToolsPane = "tex" | "comments";

/** What anything inside the phone shell can ask of it. */
export interface PhoneShellApi {
  openFiles: () => void;
  openTools: (pane?: ToolsPane) => void;
  /** Mail says whether its list is what is on screen, and how to begin a message; `null` when it is not. */
  setMailList: (onNew: ((kind: "message" | "group") => void) | null) => void;
  /** Tex is one of the bar's own tabs here, so no list has a row for it as well. */
  texTab: boolean;
  /** Opens that tab. */
  openTex: () => void;
  /** Notes is picking several rows ("Select notes"). */
  selecting: boolean;
  setSelecting: (selecting: boolean) => void;
}

const PhoneShellContext = createContext<PhoneShellApi | null>(null);

export const PhoneShellProvider = PhoneShellContext.Provider;

/** The phone shell, or `null` where today's phone, a computer or the homepage is drawn. */
export function usePhoneShell(): PhoneShellApi | null {
  return useContext(PhoneShellContext);
}

/** Mail's list is on screen, so the bar of tabs is under it and its New key begins a message. */
export function usePhoneMailList(shown: boolean, onNew: (kind: "message" | "group") => void): void {
  const shell = usePhoneShell();
  const say = shell?.setMailList;
  const latest = useRef(onNew);
  latest.current = onNew;
  // Before the page is drawn: after it, the bar would be gone for the first frame.
  useLayoutEffect(() => {
    if (say === undefined || !shown) return;
    say((kind) => latest.current(kind));
    return () => say(null);
  }, [say, shown]);
}

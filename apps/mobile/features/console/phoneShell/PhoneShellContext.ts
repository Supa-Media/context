import { createContext, useContext, useLayoutEffect, useRef } from "react";
import type { News } from "./newThings";
import type { PhoneWork } from "./usePhoneWork";

/** The tools beside an open note. */
export type ToolsPane = "tex" | "comments";

/** What a page of the Work tab says of itself. */
export interface WorkPage {
  /** Back from something opened over the page (a project, a position, the teams); `null` on the page itself, which has the bar of tabs under it. */
  back: (() => void) | null;
  /** What the New key begins there. */
  news: News;
}

/** What anything inside the phone shell can ask of it. */
export interface PhoneShellApi {
  /** A drawer or Profile lies over the page, and a new page would put it away. */
  covered?: boolean;
  /** The same recording flow as Home's New menu, including consent. */
  recordMeeting?: () => void;
  openFiles: () => void;
  openTools: (pane?: ToolsPane) => void;
  /** Search over the notes, from a page that draws its own top. */
  search: () => void;
  /** Mail says whether its list is what is on screen, and how to begin a message; `null` when it is not. */
  setMailList: (onNew: ((kind: "message" | "group") => void) | null) => void;
  /** Projects and Organization, and which of them is on screen. */
  work: PhoneWork;
  workPage: WorkPage | null;
  setWorkPage: (page: WorkPage | null) => void;
  /** Home is picking several rows ("Select notes"). */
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

/** `usePhoneWorkPage` for a page that only knows late, past an early return, what it offers. */
export function PhoneWorkPage(page: WorkPage): null {
  usePhoneWorkPage(true, page);
  return null;
}

/** A page of the Work tab is on screen. What its keys do is read when they are pressed. */
export function usePhoneWorkPage(shown: boolean, { back, news }: WorkPage): void {
  const shell = usePhoneShell();
  const say = shell?.setWorkPage;
  const latest = useRef({ back, news });
  latest.current = { back, news };
  const deep = back !== null;
  const which = Object.keys(news).filter((id) => news[id as keyof News] !== undefined).join(" ");
  useLayoutEffect(() => {
    if (say === undefined || !shown) return;
    say({
      back: deep ? () => latest.current.back?.() : null,
      news: Object.fromEntries((which === "" ? [] : which.split(" ")).map((id) => [id, () => latest.current.news[id as keyof News]?.()])),
    });
    return () => say(null);
  }, [say, shown, deep, which]);
}

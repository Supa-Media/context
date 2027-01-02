import { nextFrame, returning } from "./pagePerformance";
import { Platform } from "react-native";
import { telemetryRoute } from "../privacy";
import { launchMs } from "../vitals";
import { busyParts, onBusyChange, STARTING } from "./busy";
import { noteTiming, now, type TimingEnd } from "./queue";

/**
 * Times what a person looks at while it loads. In a browser or the desktop app it reads the page rather than asking
 * each screen to say so: a screen that waits already marks itself busy for a screen reader. The iPhone and Android apps
 * have no page to read, so there the shared loading states say so themselves (`busy.ts`).
 *
 * - `open`: from the press (or the address changing) to the last part arriving, known once nothing is busy and nothing
 *   was added for `STILL_MS`, or once the person starts using it. Its `gap` is from the first part arriving to the
 *   last: how far out of step the page loaded. `launch` is the same for the first page, from when it was asked for.
 * - `wait`: a loading state that shows after a press which stays on the page (a thread, a panel, a search), or after
 *   a page has opened, from the press to it going away.
 *
 * It looks every `LOOK_MS`, and only while something is loading or just after a press, so a page at rest costs
 * nothing.
 *
 * A phone's first page draws nothing until sign-in is back: `/` and `/console` only send people on, and they and the
 * gates say they are waiting (`STARTING`). An address that changes during a launch with nothing pressed is a redirect,
 * so the launch goes on, under the new page's name, to the page it ends on.
 *
 * In the phone apps a page's last part is the last loading state going, or its first drawing where it has none. A
 * screen that waits without one of the shared loading states reads there as drawn at once.
 */
export const LOOK_MS = 100;
export const STILL_MS = 1_500;
/** How long after a press a loading state still counts as its answer, and how long a new page does. */
const PRESS_MS = 1_000;
const PAGE_PRESS_MS = 5_000;
/** The longest anything is watched. */
const LONGEST_MS = 60_000;

const BUSY = '[aria-busy="true"],[role="progressbar"],[aria-label="Loading"],[data-testid$="-loading"],[data-testid$="-waiting"]';

/** The loading states told apart. Any other is `other`, because a test id can hold a value. */
const WAITS = new Set([
  "admin-loading", "agent-mail-composer", "agent-mail-finding", "agent-mail-more", "areas-waiting", "folder-waiting",
  "app-starting", "folder-page-loading", "home-page-loading", "mail-list-page-loading", "organization-page-loading", "note-didnt-open-trying", "note-loading", "org-loading", "phone-inbox-loading", "phone-notes-loading", "projects-waiting", "tex-job-loading", "whats-new-loading",
]);
/** And by what they say, for those with no id of their own. */
const SAID: Readonly<Record<string, string>> = {
  "Loading your mail": "mail-list",
  "Loading this chat": "mail-chat",
  "Loading asks": "mail-asks",
  "Loading more": "more",
  Looking: "looking",
  Opening: "opening",
  "Loading Tex": "tex",
  "Loading the history": "tex-history",
  "Loading what Tex sees": "tex-sees",
  "Loading conversations": "tex-conversations",
  "Loading the conversation": "tex-conversation",
  "Loading your computers": "computers",
  "Loading the file": "file",
  "Loading this day": "day",
  "Loading keys": "keys",
  "Loading the trash": "trash",
};

/** A page's name: its route with every value a placeholder, and a long address no longer than a short one. */
export function pageName(pathname: string): string {
  return telemetryRoute(pathname).toLowerCase().replace(/(?:\/:value)+/g, "/:value").slice(0, 96);
}

function waitName(id: string | null, said: string | null): string {
  if (id !== null && WAITS.has(id)) return id;
  return said !== null && Object.hasOwn(SAID, said) ? SAID[said]! : "other";
}

const native = (): boolean => Platform.OS !== "web";
const hasPage = (): boolean => typeof document !== "undefined" && typeof MutationObserver !== "undefined";

/** The names of what is loading now. */
function busyNow(): Set<string> {
  if (native()) return new Set(busyParts().map(({ id, said }) => waitName(id, said)));
  return new Set([...document.querySelectorAll(BUSY)].map((element) => waitName(element.getAttribute("data-testid"), element.getAttribute("aria-label"))));
}

interface Open {
  repeat: boolean;
  kind: "launch" | "open";
  name: string;
  at: number;
  /** When the first and the last part arrived, or the last loading state went. */
  first: number | null;
  last: number | null;
  /** The last look that found it busy: where a page that never holds still (a clock, a live list) is said to end. */
  lastBusy: number | null;
  busy: boolean;
}

let open: Open | null = null;
let launched = false;
let waits = new Map<string, number>();
let pressedAt = -Infinity;
let timer: ReturnType<typeof setInterval> | null = null;
let changes: MutationObserver | null = null;

/** A page's parts: something added that a person can see, not a style, a script or a tooltip's empty box. */
function arrived(records: readonly MutationRecord[]): boolean {
  return records.some((record) => [...record.addedNodes].some((node) => (node.textContent ?? "").trim() !== "" && !["STYLE", "SCRIPT"].includes(node.nodeName)));
}

function changed(records: readonly MutationRecord[]): void {
  if (arrived(records)) partChanged();
}

/** Whether a phone has started but not yet drawn a page. */
function starting(): boolean {
  return native() && open !== null && open.kind === "launch" && open.first === null && (open.name === "/" || busyParts().some(({ id }) => id === STARTING));
}

/** Whether a new address is the launch being sent on, rather than somebody going there. */
function sentOn(): boolean {
  return native() && open !== null && open.kind === "launch" && pressedAt < open.at;
}

function partChanged(): void {
  if (open === null || starting()) return;
  const at = now();
  open.first ??= at;
  open.last = at;
}

function finish(end: TimingEnd): void {
  if (open === null) return;
  const { kind, name, at, first, lastBusy } = open;
  const until = end !== "ok" ? now() : now() - at > LONGEST_MS ? (lastBusy ?? first) : open.last;
  // A page nothing ever arrived on (a redirect, a blank first page) has no load to time, but a launch given up on does.
  const began = first ?? (kind === "launch" && end === "stopped" ? until : null);
  if (began !== null && until !== null) noteTiming({ kind, name, end, gap: Math.max(0, until - began) }, at, until);
  if (kind === "open" && open.repeat && until !== null) noteTiming({ kind: "wait", name: "page-return", end }, at, until);
  open = null;
  changes?.disconnect();
}

function look(): void {
  const at = now();
  const busy = busyNow();
  if (open !== null) {
    open.busy = busy.size > 0;
    if (open.busy && !starting()) {
      open.first ??= at;
      open.last = open.lastBusy = at;
    }
    const quiet = !open.busy && open.last !== null && at - open.last >= STILL_MS;
    if (quiet || at - open.at > LONGEST_MS) finish(open.busy ? "stopped" : "ok");
  } else {
    for (const name of busy) if (!waits.has(name)) waits.set(name, at - pressedAt <= PRESS_MS ? pressedAt : at);
    for (const [name, since] of waits) {
      if (busy.has(name) && at - since <= LONGEST_MS) continue;
      noteTiming({ kind: "wait", name, end: busy.has(name) ? "stopped" : "ok" }, since, at);
      // One that never ends is said once, not every minute: it stays held, from a time no wait can reach.
      if (busy.has(name)) waits.set(name, Infinity);
      else waits.delete(name);
    }
  }
  const waiting = [...waits.values()].some((since) => since !== Infinity);
  if (open === null && !waiting && at - pressedAt > PRESS_MS && timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

function keepLooking(): void {
  timer ??= setInterval(look, LOOK_MS);
}

/** The address changed, or the app opened: a new page begins, and one still loading was left. */
export function pageOpened(pathname: string): void {
  if (!native() && !hasPage()) return;
  const at = now();
  if (open !== null && sentOn()) {
    // What the page before it drew was on the way, so the page it ends on is timed from its own first part.
    Object.assign(open, { repeat: returning(pathname), name: pageName(pathname), first: null, last: null, lastBusy: null });
    partChanged();
    return;
  }
  const launch = !launched;
  launched = true;
  finish(open?.busy ? "left" : "ok");
  for (const [name, since] of waits) noteTiming({ kind: "wait", name, end: "left" }, since, at);
  waits = new Map();
  // A page opened from another has just drawn its frame; the first page has drawn nothing yet.
  const drawn = launch ? null : at;
  const began = native() ? Math.max(0, at - launchMs()) : 0;
  open = { repeat: returning(pathname), kind: launch ? "launch" : "open", name: pageName(pathname), at: launch ? began : at - pressedAt <= PAGE_PRESS_MS ? pressedAt : at, first: drawn, last: drawn, lastBusy: null, busy: false };
  if (native()) {
    onBusyChange(partChanged);
    if (launch) partChanged();
  } else {
    changes ??= new MutationObserver(changed);
    changes.observe(document.body, { childList: true, subtree: true });
  }
  keepLooking();
}

/** Somebody is using the page: what it adds from here on is their doing, so a page that is not busy has loaded. */
function used(): void {
  if (open !== null && !open.busy && !starting()) finish("ok");
}

function pressed(): void {
  // Nothing is drawn yet, so a press can't have asked for anything.
  if (starting()) return;
  used();
  pressedAt = now();
  nextFrame(pressedAt);
  keepLooking();
}

/** How far a finger may move and still have pressed rather than scrolled. */
const STILL_FINGER = 10;
let finger: { x: number; y: number } | null = null;
interface Touch {
  nativeEvent: { pageX: number; pageY: number };
}

/** The phone apps' presses, heard on the way down to whatever takes them. For the view round the whole app. */
export const TOUCHES = {
  onTouchStartCapture: ({ nativeEvent }: Touch): void => {
    finger = { x: nativeEvent.pageX, y: nativeEvent.pageY };
  },
  onTouchEndCapture: ({ nativeEvent }: Touch): void => {
    const still = finger !== null && Math.hypot(nativeEvent.pageX - finger.x, nativeEvent.pageY - finger.y) <= STILL_FINGER;
    finger = null;
    if (still) pressed();
  },
};

/** Listens for presses in a browser, so a wait is counted from the press that began it. */
export function watchPresses(): () => void {
  if (native() || typeof document === "undefined") return () => {};
  const entered = (event: KeyboardEvent) => {
    if (event.key === "Enter") pressed();
    else used();
  };
  document.addEventListener("click", pressed, true);
  document.addEventListener("keydown", entered, true);
  return () => {
    document.removeEventListener("click", pressed, true);
    document.removeEventListener("keydown", entered, true);
  };
}

/** Tests only. */
export function resetScreensForTests(): void {
  if (timer !== null) clearInterval(timer);
  changes?.disconnect();
  timer = null;
  changes = null;
  open = null;
  launched = false;
  finger = null;
  waits = new Map();
  pressedAt = -Infinity;
}

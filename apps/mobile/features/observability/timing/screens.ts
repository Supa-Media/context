import { telemetryRoute } from "../privacy";
import { noteTiming, now, type TimingEnd } from "./queue";

/**
 * Times what a person looks at while it loads, in a browser or the desktop app, by reading the page rather than by
 * asking each screen to say so: a screen that waits already marks itself busy for a screen reader.
 *
 * - `open`: from the press (or the address changing) to the last part arriving, known once nothing is busy and nothing
 *   was added for `STILL_MS`, or once the person starts using it. Its `gap` is from the first part arriving to the
 *   last: how far out of step the page loaded. `launch` is the same for the first page, from when it was asked for.
 * - `wait`: a loading state that shows after a press which stays on the page (a thread, a panel, a search), or after
 *   a page has opened, from the press to it going away.
 *
 * It looks every `LOOK_MS`, and only while something is loading or just after a press, so a page at rest costs
 * nothing. The phone apps have no page to read: there, only their calls are timed.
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
  "note-didnt-open-trying", "note-loading", "org-loading", "projects-waiting", "tex-job-loading", "whats-new-loading",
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

function waitName(element: Element): string {
  const id = element.getAttribute("data-testid");
  if (id !== null && WAITS.has(id)) return id;
  const said = element.getAttribute("aria-label");
  return said !== null && Object.hasOwn(SAID, said) ? SAID[said]! : "other";
}

interface Open {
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
let waits = new Map<string, number>();
let pressedAt = -Infinity;
let timer: ReturnType<typeof setInterval> | null = null;
let changes: MutationObserver | null = null;

/** A page's parts: something added that a person can see, not a style, a script or a tooltip's empty box. */
function arrived(records: readonly MutationRecord[]): boolean {
  return records.some((record) => [...record.addedNodes].some((node) => (node.textContent ?? "").trim() !== "" && !["STYLE", "SCRIPT"].includes(node.nodeName)));
}

function changed(records: readonly MutationRecord[]): void {
  if (open === null || !arrived(records)) return;
  const at = now();
  open.first ??= at;
  open.last = at;
}

function finish(end: TimingEnd): void {
  if (open === null) return;
  const { kind, name, at, first, lastBusy } = open;
  const until = end !== "ok" ? now() : now() - at > LONGEST_MS ? (lastBusy ?? first) : open.last;
  // A page nothing ever arrived on (a redirect, a blank first page) has no load to time.
  if (first !== null && until !== null) noteTiming({ kind, name, end, gap: Math.max(0, until - first) }, at, until);
  open = null;
  changes?.disconnect();
}

function look(): void {
  const at = now();
  const busy = new Set([...document.querySelectorAll(BUSY)].map(waitName));
  if (open !== null) {
    open.busy = busy.size > 0;
    if (open.busy) {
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
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
  const at = now();
  const launch = changes === null;
  finish(open?.busy ? "left" : "ok");
  for (const [name, since] of waits) noteTiming({ kind: "wait", name, end: "left" }, since, at);
  waits = new Map();
  // A page opened from another has just drawn its frame; the first page has drawn nothing yet.
  const drawn = launch ? null : at;
  open = { kind: launch ? "launch" : "open", name: pageName(pathname), at: launch ? 0 : at - pressedAt <= PAGE_PRESS_MS ? pressedAt : at, first: drawn, last: drawn, lastBusy: null, busy: false };
  changes ??= new MutationObserver(changed);
  changes.observe(document.body, { childList: true, subtree: true });
  keepLooking();
}

/** Somebody is using the page: what it adds from here on is their doing, so a page that is not busy has loaded. */
function used(): void {
  if (open !== null && !open.busy) finish("ok");
}

/** Listens for presses, so a wait is counted from the press that began it. */
export function watchPresses(): () => void {
  if (typeof document === "undefined") return () => {};
  const pressed = () => {
    used();
    pressedAt = now();
    keepLooking();
  };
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
  waits = new Map();
  pressedAt = -Infinity;
}

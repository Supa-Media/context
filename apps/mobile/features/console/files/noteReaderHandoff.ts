/**
 * The note reader's hand-off to the app (web only).
 *
 * A note address cold-starts the whole app, which takes seconds on a phone. A small script that runs before the app
 * boots shows the note read-only in a fixed overlay (`#note-reader`) and, when it has read it, leaves what it read on
 * `window.__noteReader` and fires `note-reader:ready`. This module is the app's side of that:
 *
 *  - **The read is taken once.** The first note the file browser opens closes the hand-off. When that note is the
 *    one the reader read (same workspace id, same stored path), the reader's answer is that open's read and nothing
 *    is asked of the network; anything else, or a reader that had not answered yet, and the open reads as it always
 *    did. A ready event that lands after that is ignored: the app's own read is already on its way.
 *  - **The grant is seeded once,** in memory, into the console's grant cache for the same workspace, so the app does
 *    not mint a second one straight away. It is never stored and never logged.
 *  - **The overlay goes** when the app's editor shows a note (at the line the person had scrolled it to, `handOver`), when the app opens a note other than the reader's, or
 *    `NOTE_READER_BACKSTOP_MS` after the hand-off is installed, whichever comes first.
 *
 * Pure apart from the host it is given; `noteReaderHandoff()` is the one bound to the page.
 */

import type { ConsoleGrant } from "../../agent/consoleGrantCache";
import { trackEvent } from "../../observability/client";
import { readNoteAnswer, type GatewayNoteRead } from "./gatewayNoteRead";

export const NOTE_READER_OVERLAY_ID = "note-reader";
export const NOTE_READER_READY_EVENT = "note-reader:ready";
/** Fired by the reader when it has finished, shown or not; its word is on `window.__noteReaderOutcome`. */
export const NOTE_READER_OUTCOME_EVENT = "note-reader:outcome";
/** The fixed words the reader finishes with. Anything else is counted as `other`. */
export const NOTE_READER_OUTCOMES = ["shown", "late", "no-address", "no-sign-in", "no-workspace", "no-grant", "no-read", "failed"] as const;

/** How the reader finished, as the app counts it: a fixed word, the milliseconds it took, whether it renewed the sign-in. */
export interface NoteReaderOutcome {
  outcome: (typeof NOTE_READER_OUTCOMES)[number] | "other";
  ms: number;
  renewed: boolean;
}

/** The reader's outcome when it left one, read by name and clamped to the fixed words, or `null`. */
export function noteReaderOutcome(value: unknown): NoteReaderOutcome | null {
  if (!value || typeof value !== "object") return null;
  const { outcome, ms, renewed } = value as Record<string, unknown>;
  if (typeof outcome !== "string") return null;
  const word = (NOTE_READER_OUTCOMES as readonly string[]).includes(outcome) ? (outcome as NoteReaderOutcome["outcome"]) : "other";
  const took = typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? Math.min(Math.round(ms), 60_000) : 0;
  return { outcome: word, ms: took, renewed: renewed === true };
}
/** What scrolls in the reader, and in the app: a phone's page, else the editor itself. */
const NOTE_READER_SCROLLER = ".nr-scroll";
const APP_SCROLLERS = ['[data-testid="note-scroll"]', ".cm-scroller"] as const;
const HAND_OVER_FRAMES = 60;
/** However the app's open goes, the overlay never outstays this. */
export const NOTE_READER_BACKSTOP_MS = 10_000;

/** What the reader leaves on `window.__noteReader`. */
export interface NoteReaderValue {
  slug: string;
  path: string;
  workspaceId: string;
  read: GatewayNoteRead;
  grant: ConsoleGrant;
  /** The console instance the reader minted for, when it says: the app's next mint for it then replaces that token. */
  consoleInstanceId?: string;
}

/** The page, as far as this module touches it. */
export interface NoteReaderHost {
  __noteReader?: unknown;
  __noteReaderOutcome?: unknown;
  document?: {
    getElementById(id: string): { remove(): void; querySelector?(selector: string): { scrollTop: number } | null } | null;
    querySelector?(selector: string): { scrollTop: number; scrollHeight: number; clientHeight: number } | null;
  };
  requestAnimationFrame?(fn: () => void): unknown;
  addEventListener?(type: string, listener: () => void): void;
  setTimeout(fn: () => void, ms: number): unknown;
}

function grantOf(value: unknown): ConsoleGrant | null {
  if (!value || typeof value !== "object") return null;
  const { accessToken, expiresAt, scopes } = value as Record<string, unknown>;
  if (typeof accessToken !== "string" || accessToken === "" || typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return null;
  if (!Array.isArray(scopes) || !scopes.every((scope) => typeof scope === "string")) return null;
  return { accessToken, expiresAt, scopes: [...scopes] };
}

/** The reader's value when it is whole, or `null`. Fields are read by name, never spread. */
export function noteReaderValue(value: unknown): NoteReaderValue | null {
  if (!value || typeof value !== "object") return null;
  const { slug, path, workspaceId, read, grant, consoleInstanceId } = value as Record<string, unknown>;
  if (typeof slug !== "string" || typeof path !== "string" || path === "" || typeof workspaceId !== "string" || workspaceId === "") return null;
  const answer = readNoteAnswer(read);
  const held = grantOf(grant);
  if (answer === null || held === null) return null;
  return {
    slug,
    path,
    workspaceId,
    read: answer,
    grant: held,
    ...(typeof consoleInstanceId === "string" && /^[a-zA-Z0-9-]{1,64}$/.test(consoleInstanceId) ? { consoleInstanceId } : {}),
  };
}

export interface NoteReaderHandoff {
  /**
   * The reader's read for the note being opened, or `null`. The first call closes the hand-off whatever it answers:
   * only the app's first open can use it. A different note being opened takes the overlay away.
   */
  takeRead(open: { workspaceId: string; path: string }): GatewayNoteRead | null;
  /** The reader's grant for `workspaceId`, once, or `null`. */
  takeGrant(workspaceId: string): { grant: ConsoleGrant; consoleInstanceId?: string } | null;
  /** The console instance the reader minted for, without taking anything. */
  instanceId(): string | undefined;
  /** Signed out: hold nothing the reader left. */
  forget(): void;
  /** Take the overlay away. Safe to call any number of times. */
  dismiss(): void;
  /** The app's editor shows the note: take the overlay away, with the note scrolled to where the person had read to. */
  handOver(): void;
}

export function createNoteReaderHandoff(
  host: NoteReaderHost,
  backstopMs = NOTE_READER_BACKSTOP_MS,
  /** Told once how the reader finished, when this page had a reader (`trackEvent` on the page). */
  report?: (outcome: NoteReaderOutcome) => void,
): NoteReaderHandoff {
  let readClosed = false;
  let reported = false;
  const reportOutcome = (): void => {
    if (reported || report === undefined) return;
    const outcome = noteReaderOutcome(host.__noteReaderOutcome);
    if (outcome === null) return;
    reported = true;
    report(outcome);
  };
  let read: { workspaceId: string; path: string; read: GatewayNoteRead } | null = null;
  let grant: { workspaceId: string; grant: ConsoleGrant; consoleInstanceId?: string } | null = null;
  let grantTaken = false;

  /**
   * Move what the reader left off the page and into this closure: the read only while no note has been opened yet,
   * the grant until its one use.
   */
  const collect = (): void => {
    const value = noteReaderValue(host.__noteReader);
    if (host.__noteReader !== undefined) host.__noteReader = undefined;
    if (value === null) return;
    if (!readClosed && read === null) read = { workspaceId: value.workspaceId, path: value.path, read: value.read };
    if (grant === null && !grantTaken) {
      grant = {
        workspaceId: value.workspaceId,
        grant: value.grant,
        ...(value.consoleInstanceId !== undefined ? { consoleInstanceId: value.consoleInstanceId } : {}),
      };
    }
  };

  const dismiss = () => {
    host.document?.getElementById(NOTE_READER_OVERLAY_ID)?.remove();
  };

  /*
    The app's editor is here. A person who has scrolled the reader is kept at their line: the overlay waits, for a
    second at the most, until the app's scroller is tall enough to stand where theirs does.
  */
  let handing = false;
  const handOver = (): void => {
    if (handing) return;
    const overlay = host.document?.getElementById(NOTE_READER_OVERLAY_ID) ?? null;
    const at = overlay?.querySelector?.(NOTE_READER_SCROLLER)?.scrollTop ?? 0;
    if (at <= 0 || host.requestAnimationFrame === undefined) return dismiss();
    handing = true;
    let frames = 0;
    const settle = (): void => {
      const scroller = APP_SCROLLERS.map((selector) => host.document?.querySelector?.(selector) ?? null).find((each) => each !== null) ?? null;
      if (scroller !== null && scroller.scrollHeight - scroller.clientHeight >= at) scroller.scrollTop = at;
      else if (frames++ < HAND_OVER_FRAMES) return void host.requestAnimationFrame!(settle);
      dismiss();
    };
    settle();
  };

  // Once the app has opened a note the read is too late and dropped; the grant may still save a mint.
  host.addEventListener?.(NOTE_READER_READY_EVENT, collect);
  host.addEventListener?.(NOTE_READER_OUTCOME_EVENT, reportOutcome);
  reportOutcome();
  host.setTimeout(dismiss, backstopMs);

  return {
    takeRead(open) {
      if (readClosed) return null;
      collect();
      readClosed = true;
      const value = read;
      read = null;
      if (value === null) return null;
      if (value.workspaceId !== open.workspaceId || value.path !== open.path) {
        dismiss();
        return null;
      }
      return value.read;
    },
    takeGrant(workspaceId) {
      if (grant === null && !grantTaken) collect();
      if (grant === null || grant.workspaceId !== workspaceId) return null;
      const taken = grant;
      grant = null;
      grantTaken = true;
      return { grant: taken.grant, ...(taken.consoleInstanceId !== undefined ? { consoleInstanceId: taken.consoleInstanceId } : {}) };
    },
    instanceId() {
      if (grant === null && !grantTaken) collect();
      return grant?.consoleInstanceId;
    },
    forget() {
      // What the reader left on the page goes with what was already collected.
      collect();
      readClosed = true;
      read = null;
      grant = null;
      grantTaken = true;
    },
    dismiss,
    handOver,
  };
}

const inert: NoteReaderHandoff = { takeRead: () => null, takeGrant: () => null, instanceId: () => undefined, forget: () => {}, dismiss: () => {}, handOver: () => {} };
let bound: NoteReaderHandoff | null = null;

/** The hand-off for this page: a no-op off the web, installed (backstop timer, ready listener) on first use. */
export function noteReaderHandoff(): NoteReaderHandoff {
  if (bound !== null) return bound;
  const page = globalThis as unknown as NoteReaderHost & { document?: unknown };
  if (typeof page.document !== "object" || page.document === null || typeof page.addEventListener !== "function") return inert;
  bound = createNoteReaderHandoff(page, NOTE_READER_BACKSTOP_MS, (outcome) => trackEvent("note_reader", { ...outcome }));
  return bound;
}

/** Tests only: forget the page's hand-off so the next use installs a fresh one. */
export function resetNoteReaderHandoffForTests(): void {
  bound = null;
}

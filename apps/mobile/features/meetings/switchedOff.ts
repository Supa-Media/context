import { useSyncExternalStore } from "react";
import { keyFor, parseKey } from "../offline/keys";
import type { KeyValueStore } from "../offline/memory";
import { openStore } from "../offline/store";
import { clearScheduledMeetings } from "./scheduled";

/**
 * The workspaces Meetings is turned off in, as this device last heard. The console says it whenever it reads a
 * workspace's switches (`../console/plugins/meetingsOn.ts`), so that Meetings doesn't flash up while they are read again,
 * and so the pages outside the console, and the phone's Record widget, know it with nothing asked and with no network.
 *
 * A workspace nobody has said anything about has Meetings on. What is kept is an id and nothing else; it goes with the
 * workspace and with signing out, as every key of this namespace does. It decides what is offered and never what is
 * kept: a meeting being recorded, and one waiting to be sent, don't ask it.
 */
export interface SwitchedOff {
  /** What this device kept has been read. Until then nothing starts by itself. */
  readonly read: boolean;
  readonly in: ReadonlySet<string>;
  /** The person's own workspace is one of them, where every meeting is filed: known here without asking which it is. */
  readonly own: boolean;
}

/** What is kept for a workspace with Meetings off: whether it is the person's own. */
type Kept = "own" | "shared";
const WORDS: Readonly<Record<Kept, string>> = { own: "meetings, own", shared: "meetings" };

const stateOf = (read: boolean, off: ReadonlyMap<string, Kept>): SwitchedOff => ({ read, in: new Set(off.keys()), own: [...off.values()].includes("own") });
const NOTHING = stateOf(false, new Map());

let kept: ReadonlyMap<string, Kept> = new Map();

let state = NOTHING;
let reading: Promise<void> | null = null;
/** A sign-out starts a new one, so an answer still on its way for the last person is dropped. */
let session = 0;
/** What the console said in this session, which is newer than what was kept. */
let heard = new Map<string, Kept | null>();
/** How many times a workspace's switch was heard to change, so that an answer asked for before one is known to be old. */
const changes = new Map<string, number>();
export const meetingsOffChanges = (workspaceId: string): number => changes.get(workspaceId) ?? 0;
/** Whether the workspace itself answered since this sign-in: what is remembered, and nothing remembered, are not answers. */
export const meetingsOffHeard = (workspaceId: string): boolean => heard.has(workspaceId);
const listeners = new Set<() => void>();

function emit(read: boolean, off: ReadonlyMap<string, Kept>): void {
  kept = off;
  state = stateOf(read, off);
  for (const listener of listeners) listener();
}

function read(open: () => KeyValueStore): Promise<void> {
  const mine = session;
  reading ??= (async () => {
    const found = new Map<string, Kept>();
    try {
      const kv = open();
      for (const key of await kv.keys()) {
        const parsed = parseKey(key);
        if (parsed?.kind !== "appsOff") continue;
        const words = await kv.get(key);
        if (words === WORDS.own || words === WORDS.shared) found.set(parsed.workspaceId, words === WORDS.own ? "own" : "shared");
      }
    } catch {
      // A device that can't be read says nothing, and Meetings is on.
    }
    if (mine !== session) return;
    for (const [id, off] of heard) {
      if (off === null) found.delete(id);
      else found.set(id, off);
    }
    emit(true, found);
  })();
  return reading;
}

/** Whose answers count: a console still drawn after a sign-out says nothing into the next person's session. */
export const meetingsSession = (): number => session;

/** The workspace the console last had open, for the meeting pages a phone shows outside it. */
let opened: string | null = null;
export const lastOpened = (): string | null => opened;
export const sayOpened = (workspaceId: string | null): void => void (opened = workspaceId);

/** What the console just read of one workspace's switches. The write follows; one that fails costs only the next start. */
export function sayMeetingsOff(workspaceId: string, off: Kept | null, open: () => KeyValueStore = openStore): void {
  const first = !heard.has(workspaceId);
  heard.set(workspaceId, off);
  if ((kept.get(workspaceId) ?? null) === off && state.read) {
    // Nothing else changed, and whoever waits for an answer has one.
    if (first) emit(true, kept);
    return;
  }
  changes.set(workspaceId, meetingsOffChanges(workspaceId) + 1);
  const next = new Map(kept);
  if (off === null) next.delete(workspaceId);
  else next.set(workspaceId, off);
  emit(state.read, next);
  void (async () => {
    const key = keyFor("appsOff", workspaceId);
    if (off === null) await open().remove(key);
    else await open().set(key, WORDS[off]);
  })().catch(() => {});
}

/** For sign-out: the next session reads the device again. */
export function forgetMeetingsOff(): void {
  session += 1;
  reading = null;
  heard = new Map();
  opened = null;
  emit(false, new Map());
  // And the day on the iPhone's home screen: another account can sign in without the app's frame seeing it.
  clearScheduledMeetings();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void read(openStore);
  return () => listeners.delete(listener);
}

export function useMeetingsOff(): SwitchedOff {
  return useSyncExternalStore(subscribe, () => state, () => NOTHING);
}

import { isWritableProperty, whyNotWritable } from "@context/sdk/operations";
import type { NotePage, NoteQueryInput } from "@context/sdk";
import type { FolderListSource, ListNote, ListSource } from "../../console/files/listBlock/model";
import type { ListWriteBack } from "../folderListSource";
import { currentEpoch } from "../epoch";
import { answerConflict, type Answer } from "./conflicts";
import type { ChangeStore } from "./changeStore";
import { overlaid, sameValue, type FieldValue, type PropertyChange } from "./propertyChanges";
import { applyChange, sendChanges, type ChangeIO, type SendResult } from "./sendChanges";

interface DeviceReads {
  queryNotes(input: NoteQueryInput): Promise<NotePage | null>;
  loadFront(folders: readonly string[]): Promise<readonly ListNote[] | null>;
}
type Source = FolderListSource & ListWriteBack & { onDevice?: DeviceReads };
export type WaitingSource = Source & {
  waiting: {
    list(): Promise<readonly PropertyChange[]>;
    answer(change: PropertyChange, which: Answer): Promise<boolean>;
  };
};
interface Inputs {
  workspaceId: string;
  store: ChangeStore;
  online(): boolean;
  mine(): boolean;
  send(): void;
  newId(): string;
}

type Recent = { change: PropertyChange; until: number };
type DirectPick = { key: string; value: FieldValue; path: string; noteId?: string; later?: PropertyChange; refused?: boolean };
type Flight = { again: boolean; retryRefused: boolean; promise: Promise<SendResult> };
interface Workspace {
  observers: Set<() => void>;
  recent: Recent[];
  direct: Set<DirectPick>;
  firstPick?: number;
  clockOffset?: number;
  expiry?: ReturnType<typeof setTimeout>;
  listeners: Map<Source, Set<() => void>>;
  flight?: Flight;
}

let epoch = currentEpoch();
const spaces = new Map<string, Workspace>();
let lastPick = 0;
function pickedAt() {
  lastPick = Math.max(Date.now(), lastPick + 1);
  return lastPick;
}

function shared(workspaceId: string, store: ChangeStore): Workspace {
  const id = JSON.stringify([store.account(), workspaceId]);
  if (epoch !== currentEpoch()) {
    for (const space of spaces.values()) clearTimeout(space.expiry);
    spaces.clear();
    epoch = currentEpoch();
  }
  let space = spaces.get(id);
  if (!space) {
    space = { observers: new Set(), recent: [], direct: new Set(), listeners: new Map() };
    spaces.set(id, space);
  }
  return space;
}

export function observeChanges(workspace: string, store: ChangeStore, listener: () => void) {
  const { observers } = shared(workspace, store);
  observers.add(listener);
  return () => observers.delete(listener);
}

export async function answerFromSheet(workspace: string, store: ChangeStore, change: PropertyChange,
  which: Answer, newId: () => string, active: () => boolean) {
  if (!active()) return false;
  const space = shared(workspace, store);
  const applied = await answerConflict(store, change, which, {
    newId, now: () => pickedAt() + (space.clockOffset ?? 0),
  }, active);
  if (!applied || !active()) return false;
  await notify(space);
  return true;
}

async function notify(space: Workspace, writer?: Source) {
  for (const observer of space.observers) observer();
  const sources = new Set(space.listeners.keys());
  if (writer) sources.add(writer);
  for (const source of sources) {
    if (source.remember) await source.remember([], []);
    else for (const listener of space.listeners.get(source) ?? []) listener();
  }
}

// A list may never hear from the server again. Invalidate it when the temporary
// saved values expire, grouping fields saved together into one notification.
function expire(space: Workspace, store: ChangeStore) {
  clearTimeout(space.expiry);
  if (!space.recent.length) return;
  const next = Math.min(...space.recent.map(({ until }) => until));
  space.expiry = setTimeout(() => {
    if (!store.maySend()) return;
    const now = Date.now();
    space.recent = space.recent.filter(({ until }) => until > now);
    void notify(space).catch(() => {});
    expire(space, store);
  }, Math.max(0, next - Date.now()));
  (space.expiry as { unref?: () => void }).unref?.();
}

function sameField(a: PropertyChange, b: PropertyChange) {
  return a.noteId === b.noteId && a.key === b.key;
}

export function sendWaiting(workspaceId: string, store: ChangeStore, io: ChangeIO, wrote?: () => void, retryRefused = true): Promise<SendResult> {
  const space = shared(workspaceId, store);
  if (space.flight) {
    space.flight.again = true;
    space.flight.retryRefused ||= retryRefused;
    return space.flight.promise;
  }
  const session = currentEpoch();
  async function run(): Promise<SendResult> {
    let saved = 0;
    for (;;) {
      if (!store.maySend()) return { saved, stopped: true, left: [] };
      let decided = false;
      const result = await sendChanges(store, io, (change) => {
        if (session !== currentEpoch() || !store.maySend()) return;
        const now = Date.now();
        space.recent = space.recent.filter((entry) => entry.until > now && !sameField(entry.change, change));
        space.recent.push({ change, until: now + 15_000 });
        expire(space, store);
      }, retryRefused, () => { decided = true; }, (entry) =>
        [...space.direct].some(pick => pick.key === entry.key && pick.noteId === entry.noteId));
      saved += result.saved;
      if (session !== currentEpoch() || !store.maySend()) return { ...result, saved, stopped: true };
      if (result.saved) wrote?.();
      if (result.saved || decided) await notify(space);
      if (session !== currentEpoch() || result.stopped || !space.flight?.again) return { ...result, saved };
      retryRefused = space.flight.retryRefused;
      space.flight.retryRefused = false;
      space.flight.again = false;
    }
  }
  const promise = run().finally(() => { delete space.flight; });
  space.flight = { again: false, retryRefused: false, promise };
  return promise;
}

const unavailable = "That note could not be opened.";
const failed = "That change could not be saved.";

function trimmed(value: FieldValue): FieldValue {
  return value === null ? null : typeof value === "string" ? value.trim() : value.map(item => item.trim());
}

export function waitingLists(source: Source, { workspaceId, store, online, mine, send, newId }: Inputs): WaitingSource {
  const space = shared(workspaceId, store);
  const session = currentEpoch();
  const active = () => session === currentEpoch() && store.maySend() && mine();
  const waits = (change: PropertyChange) => change.theirs === undefined && change.refused === undefined;

  async function draw(notes: readonly ListNote[], select?: readonly string[]) {
    if (!active() || !notes.length) return notes;
    const pending = await store.list().catch(() => []);
    if (!active()) return notes;
    const selected = (change: PropertyChange) => !select || select.includes(change.key);
    const now = Date.now();
    const changes = pending.filter((change) => waits(change) && selected(change));
    for (const { change, until } of space.recent) {
      if (until <= now) continue;
      if (!selected(change) || pending.some((item) => sameField(item, change))) continue;
      const note = notes.find((item) => item.noteId === change.noteId);
      if (note && sameValue(note.properties[change.key] ?? null, change.was)) changes.push(change);
    }
    return overlaid(notes, changes);
  }

  async function list(answer: ListSource | null) {
    if (!answer) return null;
    const notes = await draw(answer.notes);
    return notes === answer.notes ? answer : { ...answer, notes };
  }

  async function page(answer: NotePage, select?: readonly string[]): Promise<NotePage> {
    const rows = await draw(answer.rows, select);
    // The overlay copies rows without changing their IDs, paths or query metadata.
    return rows === answer.rows ? answer : { ...answer, rows: rows as NotePage["rows"] };
  }

  async function save(
    path: string,
    edits: readonly (readonly [string, FieldValue])[],
    options: { create?: boolean; noteId?: string } | undefined,
    seen: ListNote["properties"] | undefined,
    direct: () => Promise<string | null>,
  ): Promise<string | null> {
    if (!active()) return unavailable;
    const refused = edits.find(([key]) => !isWritableProperty(key));
    if (refused) return whyNotWritable(refused[0]);
    if (options?.create) return direct();
    // Keep the requests that were on the wire at the moment of the press,
    // even if one finishes while this pick is looking up the note.
    const earlier = [...space.direct].reverse();
    const picks = edits.map(([key, value]) => ({ key, value, id: newId(), at: pickedAt() }));
    space.firstPick ??= picks[0]?.at;
    try {
      const pending = await store.list().catch(() => null);
      if (!active()) return unavailable;
      if (!pending) return online() ? await direct() : failed;
      // A phone clock can move backwards between launches. Shift every pick
      // in this session equally, preserving their order across delayed saves.
      const offset = space.clockOffset ??= pending.reduce(
        (max, entry) => Math.max(max, entry.at + 1 - (space.firstPick ?? 0)), 0,
      );
      const parent = path.slice(0, Math.max(0, path.lastIndexOf("/")));
      const lookup = async () => (await source.load(parent, false))?.notes.find((item) => item.path === path);
      const editing = (change: PropertyChange) => edits.some(([key]) => key === change.key);
      // Resolve a move by ID. An unrelated pending field must not block the usual online writer.
      let note: ListNote | undefined;
      if (!options?.noteId) {
        note = await lookup().catch(() => undefined);
        if (!active()) return unavailable;
        if (!note?.noteId && pending.some((entry) => waits(entry) && editing(entry) && entry.path === path)) return unavailable;
      }
      const knownId = options?.noteId ?? note?.noteId;
      const matches = (change: PropertyChange) => editing(change) &&
        (knownId ? change.noteId === knownId : change.path === path);
      const previous = pending.filter(matches);
      if (knownId && !seen && !note && previous.some(entry => entry.theirs !== undefined)) {
        note = await lookup();
        if (!active() || note?.noteId !== knownId) return unavailable;
      }
      const shown = seen ?? note?.properties;
      if (!shown && previous.some(entry => entry.theirs !== undefined)) return unavailable;
      const unseen = shown && previous.some(entry =>
        entry.theirs !== undefined && !sameValue(entry.theirs, shown[entry.key] ?? null));
      let attempted = false;
      if (online() && !unseen && !previous.some(waits)) {
        attempted = true;
        const writing: DirectPick[] = picks.map(({ key, value }) => ({ key, value: trimmed(value), path, noteId: knownId }));
        for (const pick of writing) space.direct.add(pick);
        let answer;
        try {
          answer = await direct();
        } catch {
          answer = failed;
        } finally {
          for (const pick of writing) space.direct.delete(pick);
        }
        if (!active()) return unavailable;
        if (answer === null) {
          space.recent = space.recent.filter(({ change }) => !matches(change));
          expire(space, store);
          // A successful write to a reused path cannot answer the old note's question.
          if (knownId) for (const entry of previous) await store.settle(entry, null);
          if (previous.length && active()) await notify(space, source);
          if (writing.some(pick => pick.later) && online() && active()) send();
          return null;
        }
        if (online()) {
          // A definitive failure rules out a lost success, including for an undo.
          for (const pick of writing) pick.refused = true;
          const later = writing.flatMap(pick => pick.later ? [{ ...pick.later, value: pick.value }] : []);
          if (later.length) {
            await store.notWritten(later);
            if (active()) await notify(space, source);
            if (active() && online()) send();
          }
          return answer;
        }
      }
      if (!active()) return unavailable;
      for (const { key, value } of picks) {
        if (seen && Array.isArray(seen[key])) return "That can’t be saved: edit that list in the note.";
        const checked = applyChange("", key, value, seen !== undefined);
        if ("error" in checked) return `That can’t be saved: ${checked.error}.`;
      }
      note ??= await lookup();
      const noteId = note?.noteId;
      if (!note || !noteId || (options?.noteId && noteId !== options.noteId) || !active()) return unavailable;
      const before = seen ?? (unseen ? note.properties : (await draw([note]))[0]!.properties);
      if (!active()) return unavailable;
      const changes = picks.map(({ id, at, key, value: raw }) => {
        // The ordinary folder writer trims its inputs before saving.
        const value = trimmed(raw);
        const prior = earlier.find(pick => !pick.refused && pick.key === key &&
          pick.noteId === noteId);
        // Persist the latest pick even when it undoes the field. The pending
        // direct save can still land, with or without an answer reaching us.
        const change = {
          id, at: at + offset, noteId, path, key, value, was: before[key] ?? null,
          ...(seen ? { cell: true } : {}),
          ...(attempted ? { tried: value } : prior ? { tried: prior.value } : {}),
        };
        if (prior && !attempted) prior.later = change;
        return change;
      });
      await store.addMany(changes);
      if (!active()) return unavailable;
      await notify(space, source);
      if (active() && online()) send();
      return null;
    } catch {
      return failed;
    }
  }

  const wrapped: WaitingSource = {
    ...source,
    waiting: {
      async list() {
        if (!active()) return [];
        const queue = await store.list();
        return active() ? queue : [];
      },
      async answer(change, which) {
        if (!active()) return false;
        const applied = await answerConflict(store, change, which, {
          newId, now: () => pickedAt() + (space.clockOffset ?? 0),
        }, active);
        if (!applied || !active()) return false;
        await notify(space, source);
        if (active() && online()) send();
        return true;
      },
    },
    subscribe(listener) {
      const stop = source.subscribe?.(listener);
      const listeners = space.listeners.get(source) ?? new Set();
      listeners.add(listener);
      space.listeners.set(source, listeners);
      return () => {
        stop?.();
        listeners.delete(listener);
        if (!listeners.size) space.listeners.delete(source);
      };
    },
    load: async (...args) => list(await source.load(...args)),
  };
  if (source.loadFront) wrapped.loadFront = async (...args) => draw(await source.loadFront!(...args));
  if (source.loadAbouts) wrapped.loadAbouts = async (...args) => list(await source.loadAbouts!(...args));
  if (source.loadProjects) wrapped.loadProjects = async () => {
    const notes = await source.loadProjects!();
    return notes && draw(notes);
  };
  if (source.queryNotes) wrapped.queryNotes = async (input, signal) => page(await source.queryNotes!(input, signal), input.select);
  if (source.queryOffer) wrapped.queryOffer = async (input) => page(await source.queryOffer!(input), input.select);
  const device = source.onDevice;
  if (device) wrapped.onDevice = {
    ...device,
    async queryNotes(input) {
      const answer = await device.queryNotes(input);
      return answer && page(answer, input.select);
    },
    async loadFront(folders) {
      const notes = await device.loadFront(folders);
      return notes && draw(notes);
    },
  };
  if (source.setProperty) wrapped.setProperty = (path, key, value, options, seen) =>
    save(path, [[key, value]], options, seen, () => source.setProperty!(path, key, value, options, seen));
  if (source.setProperties) wrapped.setProperties = (path, changes, options) =>
    save(path, changes, options, undefined, () => source.setProperties!(path, changes, options));
  return wrapped;
}

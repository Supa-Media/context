import { isWritableProperty, whyNotWritable } from "@context/sdk/operations";
import type { NotePage, NoteQueryInput } from "@context/sdk";
import type { FolderListSource, ListNote, ListSource } from "../../console/files/listBlock/model";
import type { ListWriteBack } from "../folderListSource";
import { currentEpoch } from "../epoch";
import type { ChangeStore } from "./changeStore";
import { overlaid, sameValue, type FieldValue, type PropertyChange } from "./propertyChanges";
import { sendChanges, type ChangeIO, type SendResult } from "./sendChanges";

interface DeviceReads {
  queryNotes(input: NoteQueryInput): Promise<NotePage | null>;
  loadFront(folders: readonly string[]): Promise<readonly ListNote[] | null>;
}
type Source = FolderListSource & ListWriteBack & { onDevice?: DeviceReads };
interface Inputs {
  workspaceId: string;
  store: ChangeStore;
  online(): boolean;
  mine(): boolean;
  send(): void;
  newId(): string;
}

type Recent = { change: PropertyChange; until: number };
type Flight = { again: boolean; promise: Promise<SendResult> };
interface Workspace {
  recent: Recent[];
  listeners: Map<Source, Set<() => void>>;
  flight?: Flight;
}

let epoch = currentEpoch();
const spaces = new Map<string, Workspace>();
function shared(id: string): Workspace {
  if (epoch !== currentEpoch()) {
    spaces.clear();
    epoch = currentEpoch();
  }
  let space = spaces.get(id);
  if (!space) {
    space = { recent: [], listeners: new Map() };
    spaces.set(id, space);
  }
  return space;
}

async function notify(space: Workspace, writer?: Source) {
  const sources = new Set(space.listeners.keys());
  if (writer) sources.add(writer);
  for (const source of sources) {
    if (source.remember) await source.remember([], []);
    else for (const listener of space.listeners.get(source) ?? []) listener();
  }
}

function sameField(a: PropertyChange, b: PropertyChange) {
  return a.noteId === b.noteId && a.key === b.key;
}

export function sendWaiting(workspaceId: string, store: ChangeStore, io: ChangeIO, wrote?: () => void): Promise<SendResult> {
  const space = shared(workspaceId);
  if (space.flight) {
    space.flight.again = true;
    return space.flight.promise;
  }
  const session = currentEpoch();
  async function run(): Promise<SendResult> {
    let saved = 0;
    for (;;) {
      const result = await sendChanges(store, io, (change) => {
        if (session !== currentEpoch()) return;
        const now = Date.now();
        space.recent = space.recent.filter((entry) => entry.until > now && !sameField(entry.change, change));
        space.recent.push({ change, until: now + 15_000 });
      });
      saved += result.saved;
      if (session !== currentEpoch()) return { ...result, saved, stopped: true };
      if (result.saved) wrote?.();
      if (result.saved || result.left.length) await notify(space);
      if (session !== currentEpoch() || result.stopped || !space.flight?.again) return { ...result, saved };
      space.flight.again = false;
    }
  }
  const promise = run().finally(() => { delete space.flight; });
  space.flight = { again: false, promise };
  return promise;
}

const unavailable = "That note could not be opened.";
const failed = "That change could not be saved.";

export function waitingLists(source: Source, { workspaceId, store, online, mine, send, newId }: Inputs): Source {
  const space = shared(workspaceId);
  const session = currentEpoch();
  const active = () => session === currentEpoch() && mine();

  async function draw(notes: readonly ListNote[], select?: readonly string[]) {
    if (!active() || !notes.length) return notes;
    const pending = await store.list().catch(() => []);
    if (!active()) return notes;
    const selected = (change: PropertyChange) => !select || select.includes(change.key);
    const now = Date.now();
    space.recent = space.recent.filter((entry) => entry.until > now);
    const changes = pending.filter((change) => change.theirs === undefined && selected(change));
    for (const { change } of space.recent) {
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
    try {
      const pending = await store.list();
      if (!active()) return unavailable;
      const parent = path.slice(0, Math.max(0, path.lastIndexOf("/")));
      const lookup = async () => (await source.load(parent, false))?.notes.find((item) => item.path === path);
      const editing = (change: PropertyChange) => edits.some(([key]) => key === change.key);
      // A note can move between presses. Resolve the ID before taking the online shortcut.
      let note: ListNote | undefined;
      if (!options?.noteId && pending.some(editing)) {
        note = await lookup();
        if (!note?.noteId || !active()) return unavailable;
      }
      const knownId = options?.noteId ?? note?.noteId;
      const matches = (change: PropertyChange) => editing(change) &&
        (knownId ? change.noteId === knownId : change.path === path);
      let attempted = false;
      if (online() && !pending.some(matches)) {
        attempted = true;
        const answer = await direct().catch(() => failed);
        if (answer === null) space.recent = space.recent.filter(({ change }) => !matches(change));
        if (answer === null || online()) return answer;
      }
      if (!active()) return unavailable;
      note ??= await lookup();
      const noteId = note?.noteId;
      if (!note || !noteId || (options?.noteId && noteId !== options.noteId) || !active()) return unavailable;
      // During the refresh window an undo is relative to the saved value the list drew.
      const before = seen ?? (await draw([note]))[0]!.properties;
      if (!active()) return unavailable;
      const changes = edits.map(([key, value]) => ({
        id: newId(), noteId, path, key, value, was: before[key] ?? null, at: Date.now(),
        // The direct write may have landed even if its reply never reached the phone.
        ...(attempted ? { tried: value } : {}),
      }));
      await store.addMany(changes);
      if (!active()) return unavailable;
      await notify(space, source);
      if (active() && online()) send();
      return null;
    } catch {
      return failed;
    }
  }

  const wrapped: Source = {
    ...source,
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

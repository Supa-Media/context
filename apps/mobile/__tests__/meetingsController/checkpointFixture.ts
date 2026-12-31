import { ConvexError } from "convex/values";
import { createConvexGateway } from "../../features/meetings/convexGateway";
import { parseMeetingNote } from "@context/meetings/note";
import { expect } from "@jest/globals";
import type { FakeGateway } from "./fixtures";

/** A bucket of notes by path, with an etag that moves on every write. */
export function bucket() {
  const notes = new Map<string, { text: string; version: number }>();
  const trashed: string[] = [];
  let writes = 0;
  const refuse = (code: string) => new ConvexError({ code, message: "server prose" });
  return {
    notes,
    trashed,
    writes: () => writes,
    readNote: async ({ path }: { workspaceId: string; path: string }) => {
      const note = notes.get(path);
      if (note === undefined) throw refuse("FILE_NOT_FOUND");
      return { path, text: note.text, etag: `v${note.version}` };
    },
    writeNote: async ({ path, text, expectedEtag }: { workspaceId: string; path: string; text: string; expectedEtag?: string }) => {
      const note = notes.get(path);
      if (note !== undefined && expectedEtag !== `v${note.version}`) throw refuse("CONFLICT");
      writes += 1;
      notes.set(path, { text, version: (note?.version ?? 0) + 1 });
      return { path };
    },
    trashNote: async ({ path, expectedEtag }: { workspaceId: string; path: string; expectedEtag: string }) => {
      const note = notes.get(path);
      if (note === undefined) throw refuse("FILE_NOT_FOUND");
      if (expectedEtag !== `v${note.version}`) throw refuse("CONFLICT");
      notes.delete(path);
      trashed.push(note.text);
    },
  };
}

export function writerOver(store: ReturnType<typeof bucket>): FakeGateway {
  return createConvexGateway({
    writeNote: (args) => store.writeNote(args),
    readNote: (args) => store.readNote(args),
    trashNote: (args) => store.trashNote(args),
    resolveWorkspaceId: () => "ws-1",
    now: () => "2026-09-05T19:00:00.000Z",
  }) as unknown as FakeGateway;
}

export function onlyNote(store: ReturnType<typeof bucket>) {
  expect(store.notes.size).toBe(1);
  const [path, note] = [...store.notes.entries()][0]!;
  return { path, ...parseMeetingNote(note.text), text: note.text };
}

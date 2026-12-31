import { ConvexError } from "convex/values";
import type { FolderListing, OpenNote } from "../features/console/files/types";

export const FOLDER = "1-projects";
export const fn = (name: string) => `functions/files:${name}`;

export interface NoteServer {
  readonly files: Map<string, { text: string; version: number }>;
  readonly writes: { workspaceId: string; path: string; text: string }[];
  readonly trashed: string[];
  failWrites(): Error | null;
}

/** The server `unsavedWords.test.ts` runs over: notes in a map, a stale version refused as the real one does. */
export function serveNotes(actions: Record<string, (args: never) => Promise<unknown>>, server: NoteServer): void {
  // A note keeps its version when it is moved, as on the server.
  const version = (path: string) => `v${server.files.get(path)!.version}`;
  actions[fn("listFiles")] = async (args: never) => {
    const { path } = args as { path: string };
    const row = (kind: string, at: string) => ({ kind, path: at, name: at.split("/").pop()!, visibility: "private", inherited: "private", exception: false, readOnly: false });
    const entries = path === "" ? [row("folder", FOLDER)] : [...server.files.keys()].map((at) => row("file", at));
    return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries } as unknown as FolderListing;
  };
  actions[fn("readNote")] = async (args: never) => {
    const { path } = args as { path: string };
    const stored = server.files.get(path);
    if (stored === undefined) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    return { path, text: stored.text, etag: version(path), visibility: "private", inherited: "private", exception: false, readOnly: false } as OpenNote;
  };
  actions[fn("writeNote")] = async (args: never) => {
    const write = args as { workspaceId: string; path: string; text: string; expectedEtag?: string };
    server.writes.push(write);
    const failure = server.failWrites();
    if (failure !== null) throw failure;
    const held = server.files.has(write.path) ? version(write.path) : undefined;
    if (write.expectedEtag !== held) {
      throw new ConvexError({ code: "CONFLICT", message: "Someone else wrote this note.", currentEtag: held });
    }
    server.files.set(write.path, { text: write.text, version: (server.files.get(write.path)?.version ?? 0) + 1 });
    return { path: write.path, etag: version(write.path), conflictCheck: "conditional" };
  };
  const relocate = (from: string, to: string) => {
    for (const [path, note] of [...server.files]) {
      if (path !== from && !path.startsWith(`${from}/`)) continue;
      server.files.delete(path);
      server.files.set(to + path.slice(from.length), note);
    }
  };
  actions[fn("moveEntry")] = async (args: never) => {
    const { from, to } = args as { from: string; to: string };
    relocate(from, to);
    return { path: to };
  };
  actions[fn("trashEntry")] = async (args: never) => {
    const { path } = args as { path: string };
    server.trashed.push(path);
    relocate(path, `trash/${path}`);
    return { to: `trash/${path}` };
  };
  actions[fn("archiveEntry")] = async (args: never) => {
    const { path } = args as { path: string };
    relocate(path, `archive/${path}`);
    return { to: `archive/${path}` };
  };
}

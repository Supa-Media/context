/**
 * The file actions of a workspace hosted on this Mac.
 *
 * `useFileBrowser` is one editor over a set of actions (`useFileActions`): in
 * the cloud they are the gateway's and the control plane's; here they are the
 * Mac app's. Everything above them (autosave, titles, the tree, undo, drafts)
 * is the same code, which is what makes a local workspace work like any other.
 *
 * The Mac app keeps rows by id and answers small commands (`Command` in
 * `engine/src/lib.rs`). The console thinks in paths, so this is the
 * translation, with no React and no network in it: every call goes to
 * `execute` and nowhere else, and a failure is thrown shaped as the cloud's
 * own refusals, so the console says it the same way.
 *
 * Nothing is remembered between calls. A path is looked up each time, in one
 * question however deep it is, so a row renamed in another window can never be
 * answered from a stale id and a phone asking over the relay waits once.
 */
import { isNotePath, withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import { DEFAULT_FOLDER } from "@context/shared/src/folderRoles.cjs";
import { ConvexError } from "convex/values";
import { listingJobs } from "../jobIcons/folderJobs";
import { retitled } from "../linkedTitle";
import { baseName, duplicateName, isMarkdown, joinPath, moveTargetFor, parentPath } from "../paths";
import type { ConflictCheck, FileEntry, FolderListing, OpenNote } from "../types";
import { isDrawingPath } from "@context/drawings";
import { refusalOf } from "../../collaboration/refusals";
import { BrokenFile, deviceBytes } from "./deviceBytes";
import { inTurns } from "./inTurns";
import { MAC_ASLEEP, macAsleepWords } from "./macAsleep";
import { documentOf, isShared, type NotesDoor } from "./notesDoor";

interface DeviceNode {
  id: string;
  name: string;
  /** An older Mac app keeps no files. */
  kind: "note" | "folder" | "file";
  version: number;
  path: string;
  team?: boolean;
  /** Said to everybody but the owner, who may change anything there. */
  editable?: boolean;
  /** How it is drawn (`engine/src/looks.rs`), where somebody set it; and when it was made and last written there. */
  order?: number;
  sort?: string;
  made?: number;
  saved?: number;
  /** On a folder that was looked for: what its rows are sorted by, its own setting or one passed down to it. */
  sorted_by?: string;
}

/** A row's place, its Sort setting and its times, in the console's names. */
const drawnBy = ({ order, sort, made, saved }: DeviceNode) => ({
  ...(order === undefined ? {} : { order }),
  ...(sort === undefined ? {} : { sort }),
  ...(made === undefined ? {} : { createdAt: made }),
  ...(saved === undefined ? {} : { updatedAt: saved }),
});

/** Where Delete puts things: a folder of the same workspace, so a press never loses a note. */
export const DEVICE_TRASH = "trash";

/** Whether everybody in the workspace reads it: what is made on the Mac is private. An older Mac app doesn't say. */
const rightsOf = ({ team, editable }: DeviceNode) => {
  const reach = team === true ? "team" : "private";
  return { visibility: reach, inherited: reach, exception: false, readOnly: editable === false } as const;
};

/** How many notes are read at once: from another device the gateway holds sixteen waiting commands for a Mac, whoever asked. */
const AT_ONCE = 6;

type Failure = { code: string; message: string; currentEtag?: string };
const refusal = (failure: Failure) => new ConvexError({ ...failure });

/** What the Mac said no with (`local_notes` in the Mac app), or the way to it, in the console's words. */
function failureOf(status: number, said: { error?: string; mac?: string | null; seen?: boolean } = {}, owner = true): Failure {
  const mac = owner ? "Your computer" : "The owner's computer";
  switch (said.error) {
    case "mac_asleep":
      return { code: MAC_ASLEEP, message: macAsleepWords({ mac: said.mac ?? null, seen: said.seen !== false }, owner) };
    case "mac_old":
      return { code: "STORAGE_FAILED", message: "The Context app on the owner's computer is too old to open this for you. It works once that app is updated." };
    case "forbidden":
      return { code: "FORBIDDEN", message: owner ? "This isn't yours to change from here." : "You can't change this. Ask the owner to let you edit it." };
    case "mac_uncertain":
      return { code: "STORAGE_FAILED", message: `${mac} stopped answering before it confirmed this. It may have been done: check before you try again.` };
    case "unreachable":
      return { code: "STORAGE_FAILED", message: `Couldn't reach ${owner ? "your" : "the owner's"} computer from here. Check your connection and try again.` };
  }
  switch (status) {
    case 409:
      return { code: "CONFLICT", message: "This note changed somewhere else since you opened it." };
    case 404:
      return { code: "FILE_NOT_FOUND", message: "It isn't here any more. It may have been moved or renamed." };
    case 400:
      return { code: "PATH_INVALID", message: `${mac} couldn't save that. Check the name, and the properties at the top of the note.` };
    case 413:
      return { code: "CONTENT_TOO_LARGE", message: `This note is too large to save on ${owner ? "your" : "the owner's"} computer.` };
    case 401:
    case 403:
      // A failure and never a refusal, so what was typed is kept and tried again.
      return { code: "STORAGE_FAILED", message: "This computer isn't connected to the account that keeps this workspace. Connect it in Settings, Hosting." };
    default:
      return { code: "STORAGE_FAILED", message: "Couldn't reach the notes on this computer. Restart Context and try again." };
  }
}

/** How the whole workspace is drawn: its own Sort setting, and every icon by path. */
export interface DrawnWith { sort: string | null; icons: { path: string; icon: string }[] }

/** What the cloud orders in one press (`folderOrder.ts`), and the engine. */
const MOST_ROWS = 500;

/**
 * `owner`: the person here owns the workspace. Everybody else is held to what is shared with them, by that Mac.
 * `looked` hears how the whole workspace is drawn before each list of its top is answered, so a computer that was
 * asleep, or a change made elsewhere, needs no reading of its own.
 */
export function deviceFiles(workspace: string, localNotes: NotesDoor, owner = true, looked?: (looks: DrawnWith) => void) {
  async function ask<T>(command: Record<string, unknown>): Promise<T> {
    let failure = failureOf(503);
    try {
      const reply = await localNotes(workspace, command);
      if (reply.ok === true) return reply.value as T;
      failure = failureOf(reply.status, reply, owner);
    } catch {
      // The bridge itself refused: said as a Mac that did not answer.
    }
    throw refusal(failure);
  }

  const bytes = deviceBytes(ask);
  /** A file that came broken, in words. Every other failure is said already. */
  async function whole<T>(run: Promise<T>): Promise<T> {
    try {
      return await run;
    } catch (error) {
      if (!(error instanceof BrokenFile)) throw error;
      throw refusal({ code: "STORAGE_FAILED", message: "That file didn't come across whole. Try again." });
    }
  }

  /** `run`, with a taken name said as the cloud says it. */
  async function naming<T>(run: Promise<T>): Promise<T> {
    try {
      return await run;
    } catch (error) {
      if (codeOf(error) !== "CONFLICT") throw error;
      throw refusal({ code: "DESTINATION_EXISTS", message: "Something with that name is already there." });
    }
  }

  const children = (parent?: string) => ask<DeviceNode[]>({ op: "list", ...(parent === undefined ? {} : { parent }) });

  async function find(path: string): Promise<DeviceNode | undefined> {
    return (await ask<DeviceNode | null>({ op: "find", path })) ?? undefined;
  }

  async function resolve(path: string): Promise<DeviceNode> {
    const node = await find(path);
    if (node === undefined) throw refusal(failureOf(404));
    return node;
  }

  async function folderAt(path: string): Promise<DeviceNode | undefined> {
    if (path === "") return undefined;
    const held = await find(path);
    if (held?.kind !== "folder") throw refusal(failureOf(404));
    return held;
  }

  /** A folder's id, `undefined` for the root. `make` creates what is missing on the way down. */
  async function folderId(path: string, make = false): Promise<string | undefined> {
    if (path === "") return undefined;
    const held = await find(path);
    if (held?.kind === "folder") return held.id;
    if (held !== undefined || !make) throw refusal(failureOf(404));
    const parent = await folderId(parentPath(path), true);
    return (await create(parent, baseName(path), "folder")).id;
  }

  const create = (parent: string | undefined, name: string, kind: "note" | "folder", markdown = "") =>
    naming(ask<DeviceNode>({
      op: "create", kind, name, private: parent === undefined,
      ...(parent === undefined ? {} : { parent }),
      ...(kind === "note" ? { markdown } : {}),
    }));

  const etagOf = (node: DeviceNode) => `${node.id}-${node.version}`;

  function versionIn(etag: string): { id: string; expected: number } {
    const cut = etag.lastIndexOf("-");
    return { id: etag.slice(0, cut), expected: Number(etag.slice(cut + 1)) };
  }

  /** Whether `at` changed since the version somebody saw. Typing carries on in the shared document, wherever the note goes. */
  async function unchanged(path: string, at: DeviceNode, expectedEtag: string | undefined): Promise<void> {
    if (expectedEtag === undefined || etagOf(at) === expectedEtag) return;
    // Another note may have its name by now, and that one has another document.
    if (isShared(expectedEtag) && at.kind === "note" && documentOf((await readTogether(path)).etag) === documentOf(expectedEtag)) return;
    throw refusal({ ...failureOf(409), currentEtag: etagOf(at) });
  }

  /** The folder doing Archive's job, whatever it is called now. */
  async function archive(): Promise<string> {
    for (const [path, job] of listingJobs("", await list(""))) if (job === "archive") return path;
    return DEFAULT_FOLDER.archive;
  }

  async function list(path: string): Promise<FolderListing> {
    const folder = await folderAt(path);
    const [rows, drawn] = await Promise.all([children(folder?.id), path === "" && looked !== undefined ? looks() : null]);
    if (drawn !== null) looked!(drawn);
    const entries = rows.map((node): FileEntry => ({
      ...rightsOf(node), ...drawnBy(node), kind: node.kind === "folder" ? "folder" : "file", name: node.name, path: joinPath(path, node.name),
    }));
    return { path, folderDefault: "private", entries, truncated: false, manifestUsable: true, ...(folder?.sorted_by === undefined ? {} : { sort: folder.sorted_by }) };
  }

  /** The note, and whether that computer keeps shared documents and has none for these words yet. */
  async function look(path: string): Promise<{ note: OpenNote; unbegun: boolean }> {
    const at = await resolve(path);
    if (at.kind !== "note") throw refusal(failureOf(404));
    const { node, markdown, together } = await ask<{ node: DeviceNode; markdown: string; together?: string | null }>({ op: "read", id: at.id });
    const note = { ...rightsOf(node), path, noteId: node.id, text: markdown, etag: together ?? etagOf(node), rawEtag: etagOf(node) };
    return { note, unbegun: together === null };
  }
  const read = async (path: string) => (await look(path)).note;

  const canBegin = (path: string) => localNotes.together !== undefined && isNotePath(path) && !isDrawingPath(path);

  /** `read`, with its shared document begun, so whoever opens the note next types in the same one. */
  async function readTogether(path: string): Promise<OpenNote> {
    const { note, unbegun } = await look(path);
    if (!unbegun || !canBegin(path)) return note;
    try {
      const { text, etag } = await localNotes.together!(workspace, { path });
      return { ...note, text, etag };
    } catch {
      return note; // It is edited as it always was.
    }
  }

  /** Words over the version of the shared document they were typed on. */
  async function replace(path: string, text: string, expectedEtag: string): Promise<string> {
    try {
      return (await localNotes.together!(workspace, { path, replacement: { expectedEtag, text } })).etag;
    } catch (error) {
      const said = refusalOf(error);
      if (said !== null) throw refusal({ code: said.code, message: said.sentence });
      const status = Number((error as Error).message);
      throw refusal(status >= 400 ? failureOf(status, {}, owner) : failureOf(503, { error: "unreachable" }, owner));
    }
  }

  /** Each note opened here and the id it had there, so one moved from anywhere since is found at its new name. */
  const opened = new Map<string, string>();
  async function open(path: string): Promise<OpenNote> {
    try {
      const note = await readTogether(path);
      if (note.noteId !== undefined) opened.set(path, note.noteId);
      return note;
    } catch (error) {
      const id = opened.get(path);
      if (id === undefined || codeOf(error) !== "FILE_NOT_FOUND") throw error;
      const { node } = await ask<{ node: DeviceNode }>({ op: "read", id });
      // In the trash it is gone, as far as anybody looking for it is concerned.
      if (node.path === path || node.path.split("/")[0] === DEVICE_TRASH) throw error;
      return await readTogether(node.path);
    }
  }

  /** A save over the version it was typed on, or a new note. Never over anything else. */
  async function write(path: string, text: string, expectedEtag?: string): Promise<string> {
    try {
      // A new note under a name another one had here is not that one.
      if (expectedEtag === undefined) opened.delete(path);
      if (expectedEtag === undefined) return etagOf(await create(await folderId(parentPath(path), true), baseName(path), "note", text));
      if (isShared(expectedEtag) && localNotes.together !== undefined) return await replace(path, text, expectedEtag);
      const at = versionIn(expectedEtag);
      const { version } = await ask<{ version: number }>({ op: "save", ...at, markdown: text });
      return `${at.id}-${version}`;
    } catch (error) {
      const code = codeOf(error);
      const stale = code === "CONFLICT" || code === "DESTINATION_EXISTS";
      // A version this Mac never gave (typed while the workspace was in the cloud) names no note here, though one may be at the path.
      const unknown = expectedEtag !== undefined && (code === "FILE_NOT_FOUND" || code === "PATH_INVALID");
      if (!stale && !unknown) throw error;
      const current = await read(path).catch(() => null);
      if (unknown && (current === null || current.noteId === versionIn(expectedEtag).id)) throw error;
      throw refusal({ ...failureOf(409), ...(current === null ? {} : { currentEtag: current.etag }) });
    }
  }

  async function relocate(from: string, to: string, expectedEtag?: string): Promise<DeviceNode> {
    const at = await resolve(from);
    await unchanged(from, at, expectedEtag);
    // Refused before any folder is made for it: a folder cannot go inside itself.
    if (to.startsWith(`${from}/`)) throw refusal({ code: "PATH_INVALID", message: "A folder can't be moved into itself." });
    const parent = await folderId(parentPath(to), true);
    const move = (expected: number) => ask<DeviceNode>({ op: "move", id: at.id, expected, parent: parent ?? null, name: baseName(to) });
    try {
      return await move(at.version);
    } catch (error) {
      if (codeOf(error) !== "CONFLICT") throw error;
      // One status for two things: a taken name, or a save that landed since. Only the second is worth asking again.
      const now = at.kind === "file" ? await resolve(from) : (await ask<{ node: DeviceNode }>({ op: "read", id: at.id })).node;
      if (now.version === at.version || (expectedEtag !== undefined && !isShared(expectedEtag))) return await naming(Promise.reject(error));
      return await naming(move(now.version));
    }
  }

  const namesIn = async (folder: string) => new Set((await children(await folderId(folder, true))).map((node) => node.name));

  /** Into `folder` under its own name, or the next free one. */
  async function putAway(path: string, folder: string, expectedEtag?: string) {
    if (path === folder || path.startsWith(`${folder}/`)) {
      throw refusal({ code: "PATH_INVALID", message: `It is already in ${folder}.` });
    }
    const to = moveTargetFor(path, folder, await namesIn(folder));
    return moved(path, to, await relocate(path, to, expectedEtag), expectedEtag);
  }

  /**
   * Into the trash, which is its owner's: whoever else deletes something no longer sees it. An owner whose Mac this
   * isn't is somebody else to that Mac too.
   */
  async function trash(path: string, expectedEtag?: string) {
    if (owner) {
      try {
        return await putAway(path, DEVICE_TRASH, expectedEtag);
      } catch (error) {
        if (codeOf(error) !== "FORBIDDEN") throw error;
      }
    }
    const at = await resolve(path);
    await unchanged(path, at, expectedEtag);
    await ask({ op: "trash", id: at.id, expected: at.version });
    const to = joinPath(DEVICE_TRASH, baseName(path));
    return { kind: "moved" as const, from: path, to, paths: [to] };
  }

  async function restore(from: string, to: string) {
    if (!owner && (await find(from)) === undefined) {
      throw refusal({ code: "FILE_NOT_FOUND", message: "It's in the trash on the owner's computer. Ask them to bring it back." });
    }
    return moved(from, to, await relocate(from, to));
  }

  const moved = (from: string, to: string, node: DeviceNode, was?: string) =>
    ({ kind: "moved" as const, from, to, paths: [to], ...(node.kind === "note" ? { etag: isShared(was) ? was : etagOf(node) } : {}) });

  const keepFile = <T = DeviceNode>(file: ArrayBuffer, place: Parameters<typeof bytes.keep>[1]) => whole(bytes.keep<T>(file, place));

  async function copy(from: string, to: string): Promise<DeviceNode> {
    if (to === from || to.startsWith(`${from}/`)) throw refusal({ code: "PATH_INVALID", message: "A folder can't be copied into itself." });
    const at = await resolve(from);
    const parent = await folderId(parentPath(to), true);
    if (at.kind === "note") return await create(parent, baseName(to), "note", (await read(from)).text);
    if (at.kind === "file") return await naming(keepFile(await whole(bytes.read({ id: at.id })), { name: baseName(to), ...(parent === undefined ? {} : { parent }) }));
    const made = await create(parent, baseName(to), "folder");
    for (const child of await children(at.id)) await copy(joinPath(from, child.name), joinPath(to, child.name));
    return made;
  }

  /** What a Context app from before this could be kept doesn't know is a command. */
  async function drawing(command: Record<string, unknown>): Promise<void> {
    try {
      await ask(command);
    } catch (error) {
      if (codeOf(error) !== "PATH_INVALID") throw error;
      throw refusal({ code: "NOT_AVAILABLE", message: `Update the Context app on ${owner ? "the computer this workspace is on" : "the owner's computer"} to do this.` });
    }
  }

  /** None of either from an app that keeps none. */
  const looks = async () => await ask<DrawnWith>({ op: "looks" }).catch((error: unknown): DrawnWith => {
    if (codeOf(error) !== "PATH_INVALID") throw error;
    return { sort: null, icons: [] };
  });

  const everyNote = (text?: string, folder?: string) =>
    ask<DeviceNode[]>({ op: "query", ...(text === undefined ? {} : { text }), ...(folder === undefined ? {} : { folder }) });

  return {
    /** A file in a folder, whole and checked. */
    readFile: async ({ path }: { path: string }) => {
      const at = await resolve(path);
      if (at.kind !== "file") throw refusal(failureOf(404));
      return await whole(bytes.read({ id: at.id }));
    },
    /** Draws a folder's rows in this order, for everybody there. */
    arrangeRows: async (parent: string, paths: readonly string[]) => {
      if (paths.length > MOST_ROWS) throw refusal({ code: "TOO_MANY", message: "That is too many rows to order at once." });
      const folder = (await folderAt(parent))?.id;
      const ids = new Map((await children(folder)).map((node) => [joinPath(parent, node.name), node.id]));
      await drawing({ op: "arrange", ...(folder === undefined ? {} : { parent: folder }), ids: paths.flatMap((path) => ids.get(path) ?? []) });
    },
    /** A folder's Sort setting, or the workspace's (`""`). `inside` clears those of the folders beneath. */
    sortFolder: async (path: string, sort: string | null, inside = false) => {
      const folder = (await folderAt(path))?.id;
      await drawing({ op: "sort", ...(folder === undefined ? {} : { id: folder }), sort, inside });
    },
    setIcon: async (path: string, icon: string | null) => await drawing({ op: "icon", id: (await resolve(path)).id, icon }),
    /** A picture or a file inside a note, by its own name. */
    readAttached: async (attachment: string, signal?: AbortSignal) => await whole(bytes.read({ attachment }, signal)),
    keepAttached: async (attachment: string, file: ArrayBuffer) => void (await keepFile<unknown>(file, { attachment })),
    listFiles: ({ path }: { path: string }) => list(path),
    readNote: ({ path }: { path: string }) => open(path),
    readNotesAction: async ({ paths }: { paths: string[] }) => ({
      kind: "notes" as const,
      results: await inTurns(paths, AT_ONCE, async (path) => {
        try {
          const { note, unbegun } = await look(path);
          return { path, outcome: "read" as const, note, ...(unbegun && canBegin(path) ? { unbegun } : {}) };
        } catch (error) {
          return { path, outcome: "error" as const, ...(error as ConvexError<{ code: string; message: string }>).data };
        }
      }),
    }),
    notePathsAction: async ({ withSheets }: { withSheets?: boolean }) => {
      const paths = (await everyNote()).map((node) => node.path).filter((path) => withSheets === true || isMarkdown(path));
      return { kind: "notePaths" as const, paths };
    },
    searchContext: async (query: string, prefix?: string) => {
      const words = query.trim();
      const under = prefix === undefined || prefix === "" ? undefined : await folderId(prefix.replace(/\/$/, ""));
      const named = words === "" ? [] : (await everyNote(undefined, under)).filter((node) => node.name.toLowerCase().includes(words.toLowerCase()));
      const found = words === "" ? [] : await everyNote(words, under);
      const hits = [...new Map([...named, ...found].map((node) => [node.id, node])).values()]
        .map((node) => ({ path: node.path, title: withoutTextExtension(node.name), snippets: [] as string[] }));
      return { kind: "searchResults" as const, hits, matchCount: hits.length, matchCountIsFloor: false, indexIncomplete: false, indexMissing: false };
    },
    writeNote: async ({ path, text, expectedEtag }: { path: string; text: string; expectedEtag?: string }) => ({
      kind: "written" as const,
      path,
      etag: await write(path, text, expectedEtag),
      bytes: text.length,
      conflictCheck: "conditional" as ConflictCheck,
      forms: { created: [] as string[], occupied: [] as string[] },
    }),
    createDirectory: async ({ path }: { path: string }) => {
      await create(await folderId(parentPath(path), true), baseName(path), "folder");
      return { kind: "folderCreated" as const, path };
    },
    undoNewFolder: async ({ path }: { path: string }) => void (await trash(path)),
    moveEntry: async ({ from, to, expectedEtag, followHeading }: { from: string; to: string; expectedEtag?: string; followHeading?: boolean }) => {
      let node = await relocate(from, to, expectedEtag);
      let etag = expectedEtag;
      // Moved from here, so this app knows, and the name is free for another.
      opened.delete(from);
      if (followHeading === true && node.kind === "note") {
        const note = await read(to);
        const text = retitled(from, to, note.text);
        // The move has landed: a heading that could not follow it is not a failed move.
        if (text !== null) etag = await write(to, text, note.etag).catch(() => etag);
        node = await resolve(to);
      }
      return moved(from, to, node, etag);
    },
    copyEntry: async ({ from, to }: { from: string; to: string }) => moved(from, to, await copy(from, to)),
    duplicateEntry: async ({ path }: { path: string }) => {
      const to = joinPath(parentPath(path), duplicateName(baseName(path), await namesIn(parentPath(path))));
      return moved(path, to, await copy(path, to));
    },
    archiveEntry: async ({ path, expectedEtag }: { path: string; expectedEtag?: string }) => putAway(path, await archive(), expectedEtag),
    trashEntry: ({ path, expectedEtag }: { path: string; expectedEtag?: string }) => trash(path, expectedEtag),
    restoreTrashEntry: ({ from, to }: { from: string; to: string }) => restore(from, to),
    /** A form's answer, a change to one or a vote: made by the gateway's form tools, which say in words why not. */
    answerForm: (action: "submit" | "update" | "retract" | "vote") => async (
      { path, formId, responseId, values, vote }: { path: string; formId?: string; responseId?: string; values?: unknown; vote?: string },
    ) => {
      const said = await ask<{ ok: boolean; text: string }>({ op: "form", action, args: { path, form_id: formId, response_id: responseId, values, vote } });
      if (!said.ok) throw refusal({ code: "STORAGE_FAILED", message: said.text });
    },
  };
}

function codeOf(error: unknown): string | undefined {
  return error instanceof ConvexError ? (error.data as { code?: string }).code : undefined;
}

export type DeviceFiles = ReturnType<typeof deviceFiles>;
/** How the workspace is drawn: the part of it the tree's own hooks write. */
export type DeviceLooks = Pick<DeviceFiles, "arrangeRows" | "sortFolder" | "setIcon">;

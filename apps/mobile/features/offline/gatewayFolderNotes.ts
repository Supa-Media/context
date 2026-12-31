/**
 * A folder page's notes through the gateway's `POST /files/folder-notes` (`apps/mcp/src/live/folderNotesRoute.js`):
 * listed and parsed in the workspace's object, one hop from the app.
 *
 * Owner, 2026-11-24, of the Areas page: "it takes like 3 seconds to load", and "we should just be able to talk
 * directly to cloudflare". The control plane's `folderNotes` reached the same object several times over before it
 * answered; the gateway asks it once for the listing and once per hundred notes for their front matter.
 *
 * `null` means "ask the control plane": the gateway's own word that this is not its to answer (409 `not_object`, a
 * workspace whose notes are not in its object yet), no grant to send, a refusal the control plane words better, a
 * network failure, or a body this build cannot read. The page is never left without an answer because of this road.
 *
 * Pure apart from `fetch`; fields are read by name, never spread.
 */

import { readFolderIndex } from "../console/plugins/bundledApps";
import { queryNotes, type NoteQueryInput, type OfferQueryInput } from "@context/sdk/operations";
import { FRONT_NOTES } from "../../../mcp/src/lists/grammar.js";
import { readNoteThroughGateway } from "../console/files/gatewayNoteRead";
import type { IndexedLifecycle, ListNote, ListSource } from "../console/files/listBlock/model";
import { tableListNotes, type FolderNotesPage } from "./serverLists";
import { isSheetPath } from "@context/shared/src/fileKinds.cjs";

import { folderNotesUrl, postWithGrant } from "./folderTransport";
import { ReadCancelled, type FolderReadOptions, type FolderReadQueue } from "../console/files/folderReadQueue";
export { folderNotesUrl, postWithGrant, GATEWAY_FOLDER_NOTES_TIMEOUT_MS } from "./folderTransport";

/** Reject malformed index metadata without discarding the ordinary list row. */
function indexedLifecycle(value: unknown): IndexedLifecycle | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { path, own, etag, sealed, text } = value as Record<string, unknown>;
  if (typeof path !== "string" || typeof own !== "boolean" || (etag !== null && typeof etag !== "string")) return undefined;
  if (sealed !== undefined && typeof sealed !== "boolean") return undefined;
  // No words only where there is no sheet, or it is sealed; anything else is a shape this build does not know.
  if (text !== null && typeof text !== "string") return undefined;
  if ((text === null) !== (etag === null || sealed === true)) return undefined;
  return { path, own, etag, ...(sealed === undefined ? {} : { sealed }), text };
}

/** The gateway's answer as a page, or `null` for a body this build cannot read. */
export function folderNotesAnswer(body: unknown): FolderNotesPage | null {
  if (!body || typeof body !== "object") return null;
  const { kind, available, notes, cursor, missing, sheets } = body as Record<string, unknown>;
  if (kind !== "folderNotes" || typeof available !== "boolean" || !Array.isArray(notes) || !Array.isArray(missing)) return null;
  if (cursor !== null && typeof cursor !== "string") return null;
  const rows: FolderNotesPage["notes"] = [];
  for (const note of notes) {
    if (!note || typeof note !== "object") return null;
    const { path, updatedAt, props, text, lifecycle, rawEtag, noteId } = note as Record<string, unknown>;
    const indexed = indexedLifecycle(lifecycle);
    if (typeof path !== "string" || typeof props !== "string") return null;
    rows.push({
      path,
      props,
      ...(typeof noteId === "string" ? { noteId } : {}),
      ...(typeof rawEtag === "string" ? { rawEtag } : {}),
      ...(indexed === undefined ? {} : { lifecycle: indexed }),
      ...(typeof updatedAt === "number" && Number.isFinite(updatedAt) ? { updatedAt } : {}),
      // An about's words, where the answer carried them (`words`); a row without them is read by name as before.
      ...(typeof text === "string" ? { text } : {}),
    });
  }
  if (!missing.every((path) => typeof path === "string")) return null;
  // A level listing's lifecycle sheets (`folderNotesRoute.js`); a malformed list is dropped, never the page.
  // Each sheet listed: its words, or `null` where the gateway named it `unread`, or `indexed` (below).
  const sheetRows = Array.isArray(sheets)
    ? sheets.flatMap((sheet): { path: string; text: string | null; indexed?: true; etag?: string }[] => {
        if (!sheet || typeof sheet !== "object") return [];
        const { path, text, indexed, etag } = sheet as { path?: unknown; text?: unknown; indexed?: unknown; etag?: unknown };
        if (typeof path !== "string") return [];
        return [{ path, text: typeof text === "string" ? text : null, ...(indexed === true ? { indexed, ...(typeof etag === "string" ? { etag } : {}) } : {}) }];
      })
    : undefined;
  return { available, notes: rows, cursor, missing: missing as string[], ...(sheetRows === undefined ? {} : { sheets: sheetRows }) };
}

/** What one folder page asked of the gateway came to: the page, handed back (no grant, or `409`: notes not in the object), or none. */
export type GatewayFolderPage = { page: FolderNotesPage } | { handedBack: true } | null;

/**
 * One page through the gateway with the console grant: refused once, re-minted once, never a loop. `handedBack` for
 * the two cases the control plane may answer instead: the gateway's `409 not_object` (a workspace whose notes are not
 * in its object yet), and no grant to ask with, so the gateway was never asked (2026-12-23: a person's hourly grants
 * ran out, and every page opened after drew its folder empty). Anything else that fails is `null`, never a reason to
 * ask the control plane the same thing.
 */
export async function folderPageThroughGateway(options: {
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  folder: string;
  subfolders: boolean;
  cursor: string | undefined;
  depth?: number;
  /** With `depth`: only the front notes of the folder and its subfolders (`folderNotesRoute.js`). */
  fronts?: boolean;
  /** With `depth`: each about note's words in the same answer. */
  words?: boolean;
  /** With `depth`: the lifecycle sheets `POST /files/index` already tells of are named, their files not opened. */
  indexed?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<GatewayFolderPage> {
  const level = options.depth !== undefined;
  const body = JSON.stringify({
    folder: options.folder,
    subfolders: options.subfolders,
    ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
    ...(level ? { depth: options.depth } : {}),
    ...(level && options.fronts === true ? { fronts: true } : {}),
    ...(level && options.words === true ? { words: true } : {}),
    ...(level && options.indexed === true ? { indexed: true } : {}),
  });
  let ungranted = false;
  const token = async (refresh: false | { rejected: string }) => {
    try {
      return await options.token(refresh);
    } catch (error) {
      if (refresh === false) ungranted = true;
      throw error;
    }
  };
  const answer = await postWithGrant({
    url: options.url,
    token,
    body,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  if (ungranted || answer?.status === 409) return { handedBack: true };
  const page = answer?.status === 200 ? folderNotesAnswer(answer.body) : null;
  return page === null ? null : { page };
}

/** One page through the gateway with the console grant, or `null` for anything but a page. */
export async function folderNotesThroughGateway(options: Parameters<typeof folderPageThroughGateway>[0]): Promise<FolderNotesPage | null> {
  const answer = await folderPageThroughGateway(options);
  return answer !== null && "page" in answer ? answer.page : null;
}

/**
 * Every project the reader may see, wherever it sits, through the gateway's `POST /files/index`
 * (`apps/mcp/src/live/projectListRoute.js`): each id'd note with its front matter, for the Projects List's rows from
 * outside its folder. `null` where the gateway hands it back (a workspace whose notes are not in its object yet) or
 * cannot answer: the List then draws its own folder alone.
 */
export async function projectNotesThroughGateway(options: {
  mcpEndpoint: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<ListNote[] | null> {
  const folderUrl = folderNotesUrl(options.mcpEndpoint);
  if (folderUrl === null) return null;
  const notes = await readFolderIndex((path, request) =>
    postWithGrant({ url: new URL(path, folderUrl).href, token: options.token, retainDenial: true,
      body: JSON.stringify(request), ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.signal === undefined ? {} : { signal: options.signal }) }));
  if (!notes) return null;
  const page = folderNotesAnswer({ kind: "folderNotes", available: true, notes, cursor: null, missing: [] });
  if (page === null) throw new Error("index_unavailable");
  const list = await tableListNotes({ readNotes: async () => [], folderNotes: async () => page }, "", true);
  return list.notes as ListNote[];
}

/**
 * The front notes of `folders` (`about.md` and the rest), with each about's words, through the gateway in one call per
 * parent folder, not one per folder (Dev, 2026-12-21: "consolidate all the calls into a unified folderPageDataFetch
 * call"). A phone's home listed about thirty folders and sent thirty calls, each the whole folder's notes, to keep four
 * names of each; on a phone's link they queued for 1.2 to 2.7 seconds apiece. Now the folders that share a parent are
 * answered by one level listing of that parent (`depth: 1`), which already names its subfolders' front notes, cut to
 * the front notes (`fronts`) and carrying the about words (`words`).
 *
 * `null` for anything less than a whole answer (a parent handed back, a page with more after it, a wanted front note
 * the facts have not read), and the caller reads them from the control plane as before. A gateway that does not answer
 * throws: the control plane would ask the same object.
 */
export async function frontNotesThroughGateway(options: {
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  folders: readonly string[];
  fetchImpl?: typeof fetch;
  /** Shared queue: each parent's page is one job, so two callers asking the same parent share one call. */
  queue?: FolderReadQueue;
  priority?: FolderReadOptions["priority"];
  epoch?: number;
  signal?: AbortSignal;
}): Promise<ListNote[] | null> {
  const wanted = new Set(options.folders);
  // The workspace root's own front notes are in the root's listing, as each top-level folder's are.
  const parents = [...new Set(options.folders.map((folder) => (folder === "" ? "" : parentOf(folder))))];
  const isFront = (path: string) => wanted.has(parentOf(path)) && FRONT_NOTES.includes(path.slice(path.lastIndexOf("/") + 1));
  const readOptions: FolderReadOptions | undefined = options.queue === undefined ? undefined : {
    ...(options.priority === undefined ? {} : { priority: options.priority }),
    ...(options.epoch === undefined ? {} : { epoch: options.epoch }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  };
  const pages = await Promise.all(
    parents.map(async (parent) => {
      const load = (signal?: AbortSignal) =>
        folderPageThroughGateway({
          url: options.url,
          token: options.token,
          folder: parent,
          subfolders: false,
          cursor: undefined,
          depth: 1,
          fronts: true,
          words: true,
          fetchImpl: options.fetchImpl,
          ...(signal === undefined ? {} : { signal }),
        });
      const answer =
        options.queue === undefined
          ? await load(options.signal)
          : await options.queue.run(`front-parent:${parent}`, readOptions, (signal) => load(signal));
      if (options.signal?.aborted === true) throw new ReadCancelled();
      // A gateway that failed is not asked again through the control plane, which reaches the same object.
      if (answer === null) throw new Error("front_notes_unavailable");
      const page = "page" in answer ? answer.page : null;
      if (page === null || !page.available || page.cursor !== null) return null;
      if (page.missing.some(isFront)) return null;
      const list = await tableListNotes({ readNotes: async () => [], folderNotes: async () => page }, parent, false, 1);
      return list.notes.filter((note) => isFront(note.path));
    }),
  );
  if (pages.some((page) => page === null)) return null;
  // A front note is listed once, whichever parent's answer named it.
  const byPath = new Map<string, ListNote>();
  for (const page of pages) for (const note of page ?? []) byPath.set(note.path, note);
  return [...byPath.values()];
}

/**
 * Every `about.md` beneath `folder` with its front matter, however deep, in one call (`folderNotesRoute.js` `abouts`):
 * what the org chart needs of the areas, without their other notes. `null` where the control plane should be asked for
 * the folder instead: handed back, no grant, or a gateway from before `abouts` (400). A gateway that does not answer
 * throws, for `folderPageThroughGateway`'s reason.
 */
export async function aboutNotesThroughGateway(options: {
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  folder: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<ListSource | null> {
  let handedBack = false;
  const token = async (refresh: false | { rejected: string }) => {
    try {
      return await options.token(refresh);
    } catch (error) {
      if (refresh === false) handedBack = true;
      throw error;
    }
  };
  const folderNotes = async (folder: string, subfolders: boolean, cursor: string | undefined): Promise<FolderNotesPage> => {
    const body = JSON.stringify({ folder, subfolders, abouts: true, ...(cursor === undefined ? {} : { cursor }) });
    const answer = await postWithGrant({ url: options.url, token, body, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.signal === undefined ? {} : { signal: options.signal }) });
    if (options.signal?.aborted === true) throw new ReadCancelled();
    if (answer?.status === 409 || answer?.status === 400) handedBack = true;
    const page = answer?.status === 200 ? folderNotesAnswer(answer.body) : null;
    if (page === null) throw new Error("about_notes_unavailable");
    return page;
  };
  try {
    return await tableListNotes({ readNotes: async () => [], folderNotes }, options.folder, true);
  } catch (error) {
    if (handedBack) return null;
    throw error;
  }
}

function parentOf(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}

/**
 * One note's words for a page to draw, through the gateway's `/files/read` as a peek (no editing history started,
 * no open counted); `null` where the control plane should answer: not a Markdown note, handed back, or not readable
 * just now.
 */
export async function peekNoteThroughGateway(options: {
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  path: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<{ text: string; encrypted: boolean } | null> {
  // A note, or a sheet: the gateway serves a sheet to a peek alone (the Projects panel's pull requests, SUPA-182).
  if (!options.path.endsWith(".md") && !isSheetPath(options.path)) return null;
  try {
    const note = await readNoteThroughGateway({ url: options.url, token: options.token, path: options.path, peek: true,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}), ...(options.signal === undefined ? {} : { signal: options.signal }) });
    return note === null ? null : { text: note.text, encrypted: note.encrypted };
  } catch {
    return null;
  }
}

/** A structured query never falls back to a partial or unfiltered folder listing. */
export function queryNotesThroughGateway(
  options: Pick<Parameters<typeof postWithGrant>[0], "token" | "fetchImpl" | "timeoutMs" | "signal"> & { mcpEndpoint: string },
  input: NoteQueryInput | OfferQueryInput,
) {
  return queryNotes.call(async (path, body) => {
    const stopped = () => options.signal?.aborted === true;
    if (stopped()) throw new ReadCancelled();
    const url = new URL(path, options.mcpEndpoint);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Invalid gateway endpoint");
    const result = await postWithGrant({ ...options, retainDenial: true, url: url.href, body: JSON.stringify(body) });
    if (stopped()) throw new ReadCancelled();
    if (result?.status === 401 || result?.status === 403) throw new Error("folder_query_refused");
    if (result === null) throw new Error("note_query_unreached");
    if (result.status !== 200) throw new Error((result.body as { error?: string })?.error ?? "note_query_unavailable");
    return result.body;
  }, input);
}

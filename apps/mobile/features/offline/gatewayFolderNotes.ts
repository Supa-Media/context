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

import { FRONT_NOTES } from "../../../mcp/src/lists/grammar.js";
import { readNoteThroughGateway } from "../console/files/gatewayNoteRead";
import type { ListNote } from "../console/files/listBlock/model";
import { tableListNotes, type FolderNotesPage } from "./serverLists";
import { isSheetPath } from "@context/shared/src/fileKinds.cjs";

/** Long enough for a slow link, short enough that the control plane still answers in good time behind it. */
export const GATEWAY_FOLDER_NOTES_TIMEOUT_MS = 8_000;

/** `POST /files/folder-notes` on the gateway that serves `mcpEndpoint`, or `null`. The grant names the workspace. */
export function folderNotesUrl(mcpEndpoint: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(mcpEndpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return `${parsed.origin}/files/folder-notes`;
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
    const { path, updatedAt, props } = note as Record<string, unknown>;
    if (typeof path !== "string" || typeof props !== "string") return null;
    rows.push({ path, props, ...(typeof updatedAt === "number" && Number.isFinite(updatedAt) ? { updatedAt } : {}) });
  }
  if (!missing.every((path) => typeof path === "string")) return null;
  // A level listing's lifecycle sheets (`folderNotesRoute.js`); a malformed list is dropped, never the page.
  // Each sheet listed: its words, or `null` where the gateway named it `unread`.
  const sheetRows = Array.isArray(sheets)
    ? sheets.flatMap((sheet): { path: string; text: string | null }[] => {
        if (!sheet || typeof sheet !== "object") return [];
        const { path, text } = sheet as { path?: unknown; text?: unknown };
        if (typeof path !== "string") return [];
        return [{ path, text: typeof text === "string" ? text : null }];
      })
    : undefined;
  return { available, notes: rows, cursor, missing: missing as string[], ...(sheetRows === undefined ? {} : { sheets: sheetRows }) };
}

/** A POST to the gateway with the console grant: refused once, re-minted once, never a loop. `null` for no answer. */
export async function postWithGrant(options: {
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  body: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{ status: number; body: unknown } | null> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") return null;
  const send = async (token: string): Promise<{ status: number; body: unknown } | null> => {
    const abort = typeof AbortController === "function" ? new AbortController() : null;
    const deadline = setTimeout(() => abort?.abort(), options.timeoutMs ?? GATEWAY_FOLDER_NOTES_TIMEOUT_MS);
    try {
      const response = await doFetch(options.url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: options.body,
        ...(abort === null ? {} : { signal: abort.signal }),
      });
      const body = await response.json().catch(() => null);
      return abort?.signal.aborted ? null : { status: response.status, body };
    } catch {
      return null;
    } finally {
      clearTimeout(deadline);
    }
  };

  let token: string;
  try {
    token = await options.token(false);
  } catch {
    return null;
  }
  let answer = await send(token);
  if (answer?.status === 401) {
    try {
      token = await options.token({ rejected: token });
    } catch {
      return null;
    }
    answer = await send(token);
  }
  return answer;
}

/** What one folder page asked of the gateway came to: the page, handed back (`409`: notes not in the object), or none. */
export type GatewayFolderPage = { page: FolderNotesPage } | { handedBack: true } | null;

/**
 * One page through the gateway with the console grant: refused once, re-minted once, never a loop. `handedBack` only
 * for the gateway's `409 not_object` (a workspace whose notes are not in its object yet): the one answer the control
 * plane may give instead. Anything else that fails is `null`, never a reason to ask the control plane the same thing.
 */
export async function folderPageThroughGateway(options: {
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  folder: string;
  subfolders: boolean;
  cursor: string | undefined;
  depth?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<GatewayFolderPage> {
  const body = JSON.stringify({
    folder: options.folder,
    subfolders: options.subfolders,
    ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
    ...(options.depth === undefined ? {} : { depth: options.depth }),
  });
  const answer = await postWithGrant({ url: options.url, token: options.token, body, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}), ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}) });
  if (answer?.status === 409) return { handedBack: true };
  const page = answer?.status === 200 ? folderNotesAnswer(answer.body) : null;
  return page === null ? null : { page };
}

/** One page through the gateway with the console grant, or `null` for anything but a page. */
export async function folderNotesThroughGateway(options: Parameters<typeof folderPageThroughGateway>[0]): Promise<FolderNotesPage | null> {
  const answer = await folderPageThroughGateway(options);
  return answer !== null && "page" in answer ? answer.page : null;
}

/**
 * Every project the reader may see, wherever it sits, through the gateway's `POST /files/projects`
 * (`apps/mcp/src/live/projectListRoute.js`): each id'd note with its front matter, for the Projects List's rows from
 * outside its folder. `null` where the gateway hands it back (a workspace whose notes are not in its object yet) or
 * cannot answer: the List then draws its own folder alone.
 */
export async function projectNotesThroughGateway(options: {
  mcpEndpoint: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  fetchImpl?: typeof fetch;
}): Promise<ListNote[] | null> {
  const folderUrl = folderNotesUrl(options.mcpEndpoint);
  if (folderUrl === null) return null;
  const url = folderUrl.replace(/\/files\/folder-notes$/, "/files/projects");
  const answer = await postWithGrant({ url, token: options.token, body: "{}", ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
  if (answer?.status !== 200 || !answer.body || typeof answer.body !== "object") return null;
  const { kind, notes } = answer.body as Record<string, unknown>;
  if (kind !== "projectNotes" || !Array.isArray(notes)) return null;
  const page = folderNotesAnswer({ kind: "folderNotes", available: true, notes, cursor: null, missing: [] });
  if (page === null) return null;
  const list = await tableListNotes({ readNotes: async () => [], folderNotes: async () => page }, "", true);
  return list.notes as ListNote[];
}

/**
 * The front notes of `folders` (`about.md` and the rest, without their text) through the gateway, one page each
 * without subfolders, in place of the control plane's batch read; `null` for anything less than a whole answer
 * (a folder handed back, a page with more after it, a front note the facts have not read), and the caller reads them
 * from the control plane as before. A gateway that does not answer throws: the control plane would ask the same object. The words a page draws are read after, by name (`peekNoteThroughGateway`).
 */
export async function frontNotesThroughGateway(options: {
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  folders: readonly string[];
  fetchImpl?: typeof fetch;
}): Promise<ListNote[] | null> {
  const pages = await Promise.all(
    options.folders.map(async (folder) => {
      const answer = await folderPageThroughGateway({ url: options.url, token: options.token, folder, subfolders: false, cursor: undefined, fetchImpl: options.fetchImpl });
      // A gateway that failed is not asked again through the control plane, which reaches the same object.
      if (answer === null) throw new Error("front_notes_unavailable");
      const page = "page" in answer ? answer.page : null;
      if (page === null || !page.available || page.cursor !== null) return null;
      const isFront = (path: string) => parentOf(path) === folder && FRONT_NOTES.includes(path.slice(path.lastIndexOf("/") + 1));
      if (page.missing.some(isFront)) return null;
      const list = await tableListNotes({ readNotes: async () => [], folderNotes: async () => page }, folder, false);
      return list.notes.filter((note) => isFront(note.path));
    }),
  );
  return pages.some((page) => page === null) ? null : pages.flat() as ListNote[];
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
}): Promise<{ text: string; encrypted: boolean } | null> {
  // A note, or a sheet: the gateway serves a sheet to a peek alone (the Projects panel's pull requests, SUPA-182).
  if (!options.path.endsWith(".md") && !isSheetPath(options.path)) return null;
  try {
    const note = await readNoteThroughGateway({ url: options.url, token: options.token, path: options.path, peek: true, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
    return note === null ? null : { text: note.text, encrypted: note.encrypted };
  } catch {
    return null;
  }
}

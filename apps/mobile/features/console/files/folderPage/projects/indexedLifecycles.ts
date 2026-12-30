/**
 * What the project index last said of each project's lifecycle (SUPA-310), kept per source for the rows of a Projects
 * List: the sheet that governs it with that sheet's words, less the columns no list draws. One call brings every
 * project's (`FolderListSource.loadProjects`, read by `useOutsideProjects`), so a row whose sheet the page does not hold
 * draws from it instead of reading the sheet by name.
 *
 * Only for lists: the panel shows a step's prompt and what "done" means, which are not here, so it reads the sheet.
 *
 * An answer is good until the device hears of a change, which forgets it at once (`forgetIndexed`), so an edit is never
 * followed by the lifecycle from before it. The browser says "something changed" often, while a page loads too, so a row
 * waits for the read that follows (`indexedSettled`), and reads its sheet by name only when that has no answer for it.
 * Until then a row already drawn keeps what it showed (`lastIndexedAt`), as it keeps an old sheet: it never jumps to
 * another group and back.
 */

import type { FolderListSource, IndexedLifecycle, ListNote } from "../../listBlock/model";
import { baseName, parentPath } from "../../paths";
import { FRONT_NOTES } from "../../../../../../mcp/src/lists/grammar.js";
import type { PanelBody } from "../panel/usePanelBody";
import { lifecyclePathOf } from "./lifecycle";

export interface IndexedNearest {
  readonly path: string;
  readonly body: PanelBody;
  /** The save it tells of; null with no sheet anywhere. */
  readonly etag?: string | null;
}

/** The longest a row waits for an index read before it reads its own sheet. */
export const INDEXED_WAIT_MS = 2_500;

/** By the project's own sheet path, whichever sheet governs it. */
let answers = new WeakMap<FolderListSource, Map<string, IndexedNearest>>();
/** The same, never forgotten on a change: what each project's last answer was. */
let last = new WeakMap<FolderListSource, Map<string, IndexedNearest>>();
/** The save the page's folder listing last named for each sheet the index holds (`folderNotesRoute.js` `indexed`). */
let named = new WeakMap<FolderListSource, Map<string, string>>();
let blocked = new WeakSet<FolderListSource>();
let reading = new WeakMap<FolderListSource, Promise<unknown>>();

function nearestOf(indexed: IndexedLifecycle): IndexedNearest {
  if (indexed.etag === null) return { path: indexed.path, body: { kind: "missing" }, etag: null };
  return { path: indexed.path, etag: indexed.etag, body: indexed.text === null ? { kind: "locked" } : { kind: "text", text: indexed.text } };
}

/** The path of the lifecycle sheet a project's id note would have of its own. */
export function ownSheetOf(notePath: string): string {
  return FRONT_NOTES.includes(baseName(notePath)) ? lifecyclePathOf(parentPath(notePath), "folder") : lifecyclePathOf(notePath, "note");
}

export function rememberIndexed(source: FolderListSource, notes: readonly ListNote[]): void {
  const told = new Map(notes.flatMap((note) => (note.lifecycle === undefined ? [] : [[ownSheetOf(note.path), nearestOf(note.lifecycle)] as const])));
  blocked.delete(source);
  answers.set(source, told);
  last.set(source, told);
}

export function forgetIndexed(source: FolderListSource): void {
  answers.delete(source);
  named.delete(source);
}

/** Clear the previous snapshot too. On refusal a missing answer must not
 * turn into a separate note read for every row. */
export function clearIndexed(source: FolderListSource, refused: boolean): void {
  forgetIndexed(source);
  last.delete(source);
  if (refused) blocked.add(source);
  else blocked.delete(source);
}

/** The listing's saves for the sheets the index holds, by sheet path. */
export function rememberNamed(source: FolderListSource, etags: ReadonlyMap<string, string>): void {
  named.set(source, new Map(etags));
}

/**
 * Sheets the answers here tell at another save than the listing named: one saved between the two calls, which only its
 * own file is sure to be right about (`pageCache.ts` `readBehindIndex`).
 */
export function behindIndex(source: FolderListSource): string[] {
  const etags = named.get(source);
  if (etags === undefined) return [];
  const told = [...(answers.get(source)?.values() ?? [])];
  return [...new Set(told.filter(({ path, etag }) => etags.has(path) && etags.get(path) !== etag).map(({ path }) => path))];
}

export function indexedAt(source: FolderListSource | undefined, ownPath: string): IndexedNearest | undefined {
  if (source && blocked.has(source)) return { path: ownPath, body: { kind: "locked" } };
  return source === undefined ? undefined : answers.get(source)?.get(ownPath);
}

/** `indexedAt`, or what it was before the change that forgot it: for a row already drawn, never for a first answer. */
export function lastIndexedAt(source: FolderListSource, ownPath: string): IndexedNearest | undefined {
  return indexedAt(source, ownPath) ?? last.get(source)?.get(ownPath);
}

/** Say an index read is on its way: rows wait for it (`indexedSettled`). */
export function readingIndexed(source: FolderListSource, read: Promise<unknown>): void {
  reading.set(source, read);
  void read.catch(() => undefined).finally(() => {
    if (reading.get(source) === read) reading.delete(source);
  });
}

/** Resolves when no index read is on its way, or after `INDEXED_WAIT_MS`: a slow one never strands a row. */
export async function indexedSettled(source: FolderListSource): Promise<void> {
  const read = reading.get(source);
  if (read === undefined) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, INDEXED_WAIT_MS);
  });
  await Promise.race([read.catch(() => undefined), cap]);
  clearTimeout(timer);
}

/** Forget everything (tests, and with the page cache on signing out). */
export function forgetAllIndexed(): void {
  answers = new WeakMap();
  last = new WeakMap();
  named = new WeakMap();
  blocked = new WeakSet();
  reading = new WeakMap();
}

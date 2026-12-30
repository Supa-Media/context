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
 *
 * A page drawn from this browser's saved copy (`savedPage.ts`) draws the lifecycles that copy held (`savedIndexedAt`)
 * until each one's first answer. They are never an answer themselves, so every row still reads the current one.
 */

import type { FolderListSource, IndexedLifecycle, ListNote } from "../../listBlock/model";
import { baseName, parentPath } from "../../paths";
import { FRONT_NOTES } from "../../../../../../mcp/src/lists/grammar.js";
import type { PanelBody } from "../panel/usePanelBody";
import { keepBeside } from "../pageCacheStore";
import { baseOf } from "../sourceBase";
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
/** What a saved copy of the page held, until each project's first answer. */
let saved = new WeakMap<FolderListSource, Map<string, IndexedNearest>>();
/** The save the page's folder listing last named for each sheet the index holds (`folderNotesRoute.js` `indexed`). */
let named = new WeakMap<FolderListSource, Map<string, string>>();
let reading = new WeakMap<FolderListSource, Promise<unknown>>();

function nearestOf(indexed: IndexedLifecycle): IndexedNearest {
  if (indexed.etag === null) return { path: indexed.path, body: { kind: "missing" }, etag: null };
  return { path: indexed.path, etag: indexed.etag, body: indexed.text === null ? { kind: "locked" } : { kind: "text", text: indexed.text } };
}

/** The path of the lifecycle sheet a project's id note would have of its own. */
export function ownSheetOf(notePath: string): string {
  return FRONT_NOTES.includes(baseName(notePath)) ? lifecyclePathOf(parentPath(notePath), "folder") : lifecyclePathOf(notePath, "note");
}

function toldBy(notes: readonly ListNote[]): Map<string, IndexedNearest> {
  return new Map(notes.flatMap((note) => (note.lifecycle === undefined ? [] : [[ownSheetOf(note.path), nearestOf(note.lifecycle)] as const])));
}

export function rememberIndexed(from: FolderListSource, notes: readonly ListNote[]): void {
  const source = baseOf(from);
  const told = toldBy(notes);
  answers.set(source, told);
  last.set(source, new Map([...(last.get(source) ?? []), ...told]));
  // A project it left out keeps what the copy held until its own sheet is read.
  for (const path of told.keys()) saved.get(source)?.delete(path);
}

/** Lay in what a saved copy of the page held, unless the index has answered already. */
export function restoreIndexed(from: FolderListSource, notes: readonly ListNote[]): void {
  const source = baseOf(from);
  if (!last.has(source)) saved.set(source, toldBy(notes));
}

export function forgetIndexed(source: FolderListSource): void {
  answers.delete(baseOf(source));
}

/** The server refused this reader: nothing it was told before, and nothing a copy held, is drawn again. */
export function forgetIndexedSource(from: FolderListSource): void {
  const source = baseOf(from);
  answers.delete(source);
  last.delete(source);
  saved.delete(source);
  named.delete(source);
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
  return source === undefined ? undefined : answers.get(baseOf(source))?.get(ownPath);
}

/** What the page's saved copy held, while the index has not answered: to draw with, never the answer. */
export function savedIndexedAt(source: FolderListSource, ownPath: string): IndexedNearest | undefined {
  return saved.get(baseOf(source))?.get(ownPath);
}

/** `indexedAt`, or what it was before the change that forgot it: for a row already drawn, never for a first answer. */
export function lastIndexedAt(source: FolderListSource, ownPath: string): IndexedNearest | undefined {
  return indexedAt(source, ownPath) ?? last.get(baseOf(source))?.get(ownPath);
}

/** Say an index read is on its way: rows wait for it (`indexedSettled`). */
export function readingIndexed(from: FolderListSource, read: Promise<unknown>): void {
  const source = baseOf(from);
  reading.set(source, read);
  void read.catch(() => undefined).finally(() => {
    if (reading.get(source) === read) reading.delete(source);
  });
}

/** Resolves when no index read is on its way, or after `INDEXED_WAIT_MS`: a slow one never strands a row. */
export async function indexedSettled(source: FolderListSource): Promise<void> {
  // A row's effect runs before its page's: rows drawn with the page, as from a saved copy, let it start its read first.
  await Promise.resolve();
  const read = reading.get(baseOf(source));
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
  saved = new WeakMap();
  named = new WeakMap();
  reading = new WeakMap();
}

keepBeside({ forgetAll: forgetAllIndexed, forgetSource: forgetIndexedSource });

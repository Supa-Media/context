/**
 * A project's pull requests from the GitHub data source's sheet (Dev, 2026-12-07, part 4 of SUPA-182): every row of
 * `<data>/github/pull-requests.csv` whose `project` column names the project's id ("SUPA-12", or "SUPA-12, SUPA-40"
 * for one that serves several). CI labels each merged pull request `project:<id>` from its `Project:` line, and the
 * hourly sync keeps the labels as that column (`apps/mcp/src/data/connect/github.js`), so nobody keeps a list by hand.
 *
 * The hand-kept `prs:` line stays as the fallback for pull requests from before the labels: its entries the sheet
 * does not name are drawn after the sheet's (`withLinePrs`).
 *
 * Each row becomes the entry a `prs:` line would have written (`PrWritten`): its title, and its mark, "live" once
 * deployed, "merged" once merged, so the panel says as much where GitHub will not answer (a private repository).
 * The sheet is read once per workspace's reader every five minutes, through the page's own reader at the viewer's
 * clearance; a read that found nothing is asked again next time.
 */

import { useEffect, useState } from "react";
import type { PrState, PrWritten } from "./prState";

type SheetRead = (path: string) => Promise<{ text: string; encrypted: boolean } | null>;

/** Where the GitHub source keeps its pull requests, under the Data folder. */
export const PR_SHEET = "github/pull-requests.csv";
const KEEP_MS = 5 * 60 * 1000;

/** RFC 4180 rows: quoted fields may hold commas, quotes doubled, and line breaks. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (quoted) {
      if (char === '"' && text[at + 1] === '"') {
        field += '"';
        at += 1;
      } else if (char === '"') quoted = false;
      else field += char;
      continue;
    }
    if (char === '"' && field === "") quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Every project id the sheet names, upper-cased, with its pull requests newest first. */
export function sheetIndex(text: string): Map<string, PrWritten[]> {
  const index = new Map<string, PrWritten[]>();
  const [head, ...rows] = csvRows(text);
  if (head === undefined) return index;
  const column = (name: string) => head.findIndex((cell) => cell.trim().toLowerCase() === name);
  const [repoAt, numberAt, titleAt, projectAt, mergedAt, deployedAt, openedAt] = ["repo", "number", "title", "project", "merged", "deployed", "opened"].map(column);
  if (repoAt === -1 || numberAt === -1 || projectAt === -1) return index;
  const at = new Map<PrWritten, string>();
  const seen = new Set<string>();
  for (const row of rows) {
    const repo = (row[repoAt] ?? "").trim();
    const number = Number(row[numberAt]);
    if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo) || !Number.isSafeInteger(number) || number < 1) continue;
    const cell = (place: number) => (place === -1 ? "" : (row[place] ?? "").trim());
    const mark: PrState | null = cell(deployedAt) !== "" ? "live" : cell(mergedAt) !== "" ? "merged" : null;
    const ref: PrWritten = { repo, number, written: cell(titleAt), mark };
    at.set(ref, cell(mergedAt) || cell(openedAt));
    for (const id of new Set((row[projectAt] ?? "").split(",").map((word) => word.trim().toUpperCase()))) {
      if (id === "") continue;
      const key = `${id} ${repo.toLowerCase()}#${number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      index.set(id, [...(index.get(id) ?? []), ref]);
    }
  }
  for (const refs of index.values()) refs.sort((a, b) => (at.get(a)! < at.get(b)! ? 1 : at.get(a)! > at.get(b)! ? -1 : b.number - a.number));
  return index;
}

/** The pull requests the sheet names for project `id`, newest first; `[]` for no id or no such column. */
export function sheetPrsFor(text: string, id: string): PrWritten[] {
  return sheetIndex(text).get(id.trim().toUpperCase()) ?? [];
}

/** The sheet's pull requests, then the `prs:` line's that the sheet does not name: the line is the fallback. */
export function withLinePrs(sheet: readonly PrWritten[], line: readonly PrWritten[]): PrWritten[] {
  const key = (ref: PrWritten) => `${(ref.repo ?? "").toLowerCase()}#${ref.number}`;
  const named = new Set(sheet.map(key));
  // A line entry with no repository matches a sheet row by number alone, so it is never drawn twice.
  const numbers = new Set(sheet.map((ref) => ref.number));
  return [...sheet, ...line.filter((ref) => !named.has(key(ref)) && !(ref.repo === null && numbers.has(ref.number)))];
}

/*
  Kept per reader, then per path: a reader is one workspace's (`folderListSource`), so @supa's sheet is never answered
  from another workspace's read of the same path. A read that found nothing or failed is not kept, so the next look
  asks again rather than showing "None linked" for five minutes (SUPA-182 part 4: the panel said none while the sheet
  named six).
*/
let kept = new WeakMap<SheetRead, Map<string, { at: number; text: Promise<string | null> }>>();

/** The sheet's text, read once per reader every five minutes. */
function sheetText(path: string, read: SheetRead, now: number): Promise<string | null> {
  const byPath = kept.get(read) ?? new Map<string, { at: number; text: Promise<string | null> }>();
  kept.set(read, byPath);
  const hit = byPath.get(path);
  if (hit !== undefined && now - hit.at < KEEP_MS) return hit.text;
  const entry = { at: now, text: Promise.resolve<string | null>(null) };
  entry.text = read(path)
    .then((body) => (body === null || body.encrypted ? null : body.text))
    .catch(() => null)
    .then((text) => {
      if (text === null && byPath.get(path) === entry) byPath.delete(path);
      return text;
    });
  byPath.set(path, entry);
  return entry.text;
}

/** Forget the kept sheet (tests). */
export function forgetPrSheet(): void {
  kept = new WeakMap();
}

/** The sheet's index (`sheetIndex`), read once and parsed once; empty until read, and where there is no reader. */
export function useSheetIndex(read: SheetRead | undefined, dataFolder: string, on = true): ReadonlyMap<string, readonly PrWritten[]> {
  const [index, setIndex] = useState<ReadonlyMap<string, readonly PrWritten[]>>(EMPTY);
  useEffect(() => {
    if (read === undefined || !on) {
      setIndex(EMPTY);
      return;
    }
    let live = true;
    const path = dataFolder === "" ? PR_SHEET : `${dataFolder}/${PR_SHEET}`;
    void sheetText(path, read, Date.now()).then((text) => {
      if (live && text !== null) setIndex(sheetIndex(text));
    });
    return () => {
      live = false;
    };
  }, [read, dataFolder, on]);
  return index;
}

const EMPTY: ReadonlyMap<string, readonly PrWritten[]> = new Map();

/** A project's pull requests from the sheet's index, by its id; `[]` for none. */
export function sheetPrsOf(index: ReadonlyMap<string, readonly PrWritten[]>, id: string | null): readonly PrWritten[] {
  return id === null ? [] : (index.get(id.trim().toUpperCase()) ?? []);
}

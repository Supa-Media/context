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
 * The sheet is read once per tab every five minutes, through the page's own reader at the viewer's clearance.
 */

import { useEffect, useState } from "react";
import type { PrState, PrWritten } from "./prState";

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

/** The pull requests the sheet names for project `id`, newest first; `[]` for no id or no such column. */
export function sheetPrsFor(text: string, id: string): PrWritten[] {
  const wanted = id.trim().toUpperCase();
  if (wanted === "") return [];
  const [head, ...rows] = csvRows(text);
  if (head === undefined) return [];
  const column = (name: string) => head.findIndex((cell) => cell.trim().toLowerCase() === name);
  const [repoAt, numberAt, titleAt, projectAt, mergedAt, deployedAt, openedAt] = ["repo", "number", "title", "project", "merged", "deployed", "opened"].map(column);
  if (repoAt === -1 || numberAt === -1 || projectAt === -1) return [];
  const found: (PrWritten & { at: string })[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const projects = (row[projectAt] ?? "").split(",").map((word) => word.trim().toUpperCase());
    if (!projects.includes(wanted)) continue;
    const repo = (row[repoAt] ?? "").trim();
    const number = Number(row[numberAt]);
    if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo) || !Number.isSafeInteger(number) || number < 1) continue;
    const key = `${repo.toLowerCase()}#${number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const cell = (at: number) => (at === -1 ? "" : (row[at] ?? "").trim());
    const mark: PrState | null = cell(deployedAt) !== "" ? "live" : cell(mergedAt) !== "" ? "merged" : null;
    found.push({ repo, number, written: cell(titleAt), mark, at: cell(mergedAt) || cell(openedAt) });
  }
  return found.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.number - a.number)).map(({ at: _at, ...ref }) => ref);
}

/** The sheet's pull requests, then the `prs:` line's that the sheet does not name: the line is the fallback. */
export function withLinePrs(sheet: readonly PrWritten[], line: readonly PrWritten[]): PrWritten[] {
  const key = (ref: PrWritten) => `${(ref.repo ?? "").toLowerCase()}#${ref.number}`;
  const named = new Set(sheet.map(key));
  // A line entry with no repository matches a sheet row by number alone, so it is never drawn twice.
  const numbers = new Set(sheet.map((ref) => ref.number));
  return [...sheet, ...line.filter((ref) => !named.has(key(ref)) && !(ref.repo === null && numbers.has(ref.number)))];
}

const kept = new Map<string, { at: number; text: Promise<string | null> }>();

/** The sheet's text, read once per tab every five minutes. */
function sheetText(path: string, read: (path: string) => Promise<{ text: string; encrypted: boolean } | null>, now: number): Promise<string | null> {
  const hit = kept.get(path);
  if (hit !== undefined && now - hit.at < KEEP_MS) return hit.text;
  const text = read(path)
    .then((body) => (body === null || body.encrypted ? null : body.text))
    .catch(() => null);
  kept.set(path, { at: now, text });
  return text;
}

/** Forget the kept sheet (tests). */
export function forgetPrSheet(): void {
  kept.clear();
}

/** The pull requests the sheet names for `id`; `[]` until read, and where there is no sheet, reader or id. */
export function useSheetPrs(
  read: ((path: string) => Promise<{ text: string; encrypted: boolean } | null>) | undefined,
  dataFolder: string,
  id: string | null,
): readonly PrWritten[] {
  const [found, setFound] = useState<readonly PrWritten[]>([]);
  useEffect(() => {
    setFound([]);
    if (read === undefined || id === null) return;
    let live = true;
    const path = dataFolder === "" ? PR_SHEET : `${dataFolder}/${PR_SHEET}`;
    void sheetText(path, read, Date.now()).then((text) => {
      if (live && text !== null) setFound(sheetPrsFor(text, id));
    });
    return () => {
      live = false;
    };
  }, [read, dataFolder, id]);
  return found;
}

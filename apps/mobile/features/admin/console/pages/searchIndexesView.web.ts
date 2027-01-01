/**
 * Search's "Indexes" view: the artifact's `P.search` indexes branch and `P.search.props` (an index's
 * side panel), over the real per-workspace rows of `searchIndexes.ts`, in the artifact's state words
 * (Ready, Indexing, Catching up, Failed, Off by owner).
 */
import type { FunctionReturnType } from "convex/server";
import type { api } from "@context/convex/_generated/api";
import { esc, ic, kpi, panel, pill, plural, seg, pickedIf, waitBox } from "../kit";
import { S } from "../state";
import { ago } from "./ago";
import {
  indexRows,
  type IndexCell,
  type WorkspaceIndexes,
} from "../../searchIndexes";

export type MeaningReport = FunctionReturnType<
  typeof api.functions.meaningAdmin.meaningIndexReport
>;

const BAD = /Failed/;

/** The index row's key in the address: the slug, or the id for a workspace that no longer has one. */
export const rowKey = (row: Pick<WorkspaceIndexes, "slug" | "workspaceId">) =>
  row.slug ?? row.workspaceId;
const rowName = (row: Pick<WorkspaceIndexes, "slug">) =>
  row.slug ? `@${esc(row.slug)}` : "a deleted workspace";

/** The artifact's state word for one index cell, from the label `searchIndexes.ts` gave it. */
export function stateWord(cell: IndexCell): string {
  return cell.label === "Setting up" ? "Indexing" : cell.label;
}

/** The artifact's pill tone for a table cell. */
const tableTone = (s: string) => (s === "Ready" ? "ok" : s === "Failed" ? "bad" : s === "Off by owner" ? "" : "acc");
/** The artifact's pill tone in the side panel. */
const panelTone = (s: string) => (s === "Ready" ? "ok" : s === "Failed" ? "bad" : "acc");

const stateOf = (row: WorkspaceIndexes) => stateWord(row.meaning);

/** The rows the page lists, one for each workspace with an index; empty until the report loads. */
export const indexRowsOf = (meaning: MeaningReport | undefined): WorkspaceIndexes[] =>
  meaning === undefined ? [] : indexRows(meaning.rows);

/** The Indexes tab's badge: workspaces with a failed index, or null for none. */
export const failingCount = (rows: WorkspaceIndexes[]): number | null =>
  rows.filter((row) => stateOf(row) === "Failed").length || null;

function changedOf(row: WorkspaceIndexes): string {
  return row.changedAt === null ? "—" : ago(row.changedAt);
}

/** The Indexes view under its tabs. `loading` keeps the same panels with a Loading body. */
export function indexesHtml(
  tabs: string,
  rows: WorkspaceIndexes[],
  loading: boolean,
): string {
  const val = (x: string | number) => (loading ? "…" : String(x));
  const cnt = (s: string) => rows.filter((row) => stateOf(row) === s).length;
  const show = S.f.idx === "all" ? rows : rows.filter((row) => BAD.test(stateOf(row)));
  const kpis = `<div class="kpis">${kpi("Search by meaning", val(cnt("Ready") + " ready"), loading ? "" : cnt("Failed") + " failed")}</div>`;
  const table = show
    .map((row) => {
      const s = stateOf(row);
      return `<tr class="click" tabindex="0" data-act="sel" data-id="${esc(rowKey(row))}" aria-selected="${S.x === rowKey(row)}"><td>${pickedIf(S.x === rowKey(row), rowName(row))}</td><td>${pill(s, tableTone(s))}</td><td class="hp">${esc(changedOf(row))}</td></tr>`;
    })
    .join("");
  const body = loading
    ? waitBox()
    : `<div class="tbl"><table><tr><th>Workspace</th><th>By meaning</th><th class="hp">Changed</th></tr>${table || '<tr><td colspan="3" class="empty">Every index is healthy</td></tr>'}</table></div>`;
  const meta = loading ? "" : plural(show.length, "workspace", "workspaces");
  const acts =
    seg(
      "Show",
      [
        ["attention", "Needs attention"],
        ["all", "All"],
      ],
      S.f.idx,
      "idxf",
    );
  return `<div class="tools">${tabs}</div>${kpis}${panel("s-idx", "Indexes", meta, body, acts)}`;
}

/** The side panel for one index row (the artifact's `P.search.props`), or null when there is no such row. */
export function indexProps(row: WorkspaceIndexes): string {
  const cell = row.meaning;
  const state = stateOf(row);
  const off = state === "Off by owner";
  // The cell's own words: why it is stuck, else how far it has got.
  const figure = cell.figure ? `${cell.figure} notes` : "";
  const sub = off ? "Turned off by the workspace owner" : cell.problem ? `Last error: ${cell.problem}` : figure || (state === "Ready" ? "Up to date" : "");
  return `<div class="pph"><h3 tabindex="-1">${rowName(row)}</h3><button class="ib sm" data-act="close" aria-label="Close">${ic("x")}</button></div><div class="ppb"><div class="row"><b style="flex:1">Search by meaning</b>${off ? pill(state) : pill(state, panelTone(state))}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</div>`;
}

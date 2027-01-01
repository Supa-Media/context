/**
 * Search: the artifact's `P.search` (both views, "Speed and quality" and "Indexes") and
 * `P.search.props` (an index's side panel). Quality reads `admin.searchReport`'s `quality`; Indexes
 * reads the search-by-meaning report (`searchIndexesView.web.ts`).
 */
import { useMemo } from "react";
import { useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { seg } from "../kit";
import { FDEF, S, go, setF } from "../state";
import type { ConsolePage } from "../types";
import { qualityHtml, qualityOf } from "./searchQuality.web";
import {
  failingCount,
  indexProps,
  indexRowsOf,
  indexesHtml,
  rowKey,
} from "./searchIndexesView.web";

/** The queries and mutations behind the page. The Indexes data is read on both views (the tab's badge needs it). */
function useSearchData() {
  const indexesView = S.subs[0] === "indexes";
  const report = useQuery(
    api.functions.admin.searchReport,
    indexesView ? "skip" : { days: Math.min(+S.d, 30) },
  );
  const meaning = useQuery(api.functions.meaningAdmin.meaningIndexReport, {});
  // A new object each render would make the shell redraw forever; these only change when the data does.
  return useMemo(
    () => ({ report, meaning }),
    [report, meaning],
  );
}

type Data = ReturnType<typeof useSearchData>;
// The registry types every page as `ConsolePage`, so the shell's data arrives as `unknown` and is read as `Data` here.
type Maybe = Data | undefined;

const rowsOf = (d: Maybe) => indexRowsOf(d?.meaning);
const findRow = (d: Maybe, id: string | undefined) =>
  rowsOf(d).find((row) => rowKey(row) === id);

function drawSearch(d: Maybe): string {
  const view = S.subs[0] === "indexes" ? "indexes" : "quality";
  const rows = rowsOf(d);
  const tabs = seg(
    "View",
    [
      ["quality", "Speed and quality"],
      ["indexes", "Indexes", failingCount(rows)],
    ],
    view,
    "srch",
  );
  if (view === "indexes")
    return indexesHtml(
      tabs,
      rows,
      d === undefined || d.meaning === undefined,
    );
  return qualityHtml(
    tabs,
    d?.report ? qualityOf(d.report) : null,
    d === undefined || d.report === undefined,
  );
}

export const searchPage: ConsolePage = {
  key: "search",
  filters: { idx: "attention", from: "all" },
  windowed: () => S.subs[0] !== "indexes",
  useData: useSearchData,
  render: (d) => drawSearch(d as Maybe),
  props: (d, x) => {
    const row = findRow(d as Maybe, x);
    return row ? indexProps(row) : null;
  },
  acts: {
    srch(e) {
      go("search", e.dataset.v === "quality" ? [] : [e.dataset.v ?? ""]);
    },
    goidx(e) {
      go("search", ["indexes"], e.dataset.id ?? null, {
        f: { ...FDEF, idx: "all" },
      });
    },
    idxf(e) {
      setF("idx", e.dataset.v ?? "attention");
    },
    from(e) {
      setF("from", e.dataset.v ?? "all");
    },
  },
};

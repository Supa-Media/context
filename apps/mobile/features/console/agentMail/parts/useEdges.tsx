/** The page's columns as this window draws them, and the edge that drags each. */

import { ColumnEdge } from "./ColumnEdge";
import { fitColumns, SPLIT_FROM, useColumns, type Column } from "./columns";

/** `full`: the first column is being searched or written from, so it can't be faces. */
export function useEdges(width: number, full: boolean) {
  const { columns, drag, step, keep } = useColumns();
  const fit = fitColumns(columns, width, width >= SPLIT_FROM, full);
  const edge = (column: Column, label: string, from: "left" | "right" = "left") => (
    <ColumnEdge label={label} width={fit[column]} from={from} onResize={(to) => drag(column, to)} onStep={(way) => step(column, fit[column], way)} onDone={keep} testID={`agent-mail-edge-${column}`} />
  );
  return { fit, edge };
}

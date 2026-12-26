/** What a card shows under its title, line by line, and how tall that makes it. Pure, given how wide words are. */
import type { OrgArea, OrgHolder, OrgMetric } from "../model";
import type { OrgShow } from "../orgUi";
import { hasNumber, numberWords, shortName, type Reading } from "../readingWords";
import { FOOT, HEAD, INSET, LINE, RING, SUB } from "./sizes";

export type CardRow =
  | { readonly kind: "wait"; readonly holder: OrgHolder }
  /** Areas side by side. `short` is false where what the number is called has no room. */
  | { readonly kind: "areas"; readonly pills: readonly { readonly area: OrgArea; readonly short: boolean }[] }
  | { readonly kind: "metric"; readonly metric: OrgMetric };

export interface RowsInput {
  readonly show: OrgShow;
  readonly look: "rings" | "color";
  readonly nameOf: (area: OrgArea) => string;
  readonly reading: (metric: OrgMetric) => Reading;
  readonly textWidth: (text: string, weight: 400 | 500 | 600) => number;
}

/** A strip's own padding, its ring, and the gaps between its parts (`AreaPill`). */
const bareOf = (look: "rings" | "color") => (look === "rings" ? 5 + RING + 5 + 8 : 8 + 8);

export function areaRows(areas: readonly OrgArea[], width: number, input: RowsInput): CardRow[] {
  const { show, look, nameOf, reading, textWidth } = input;
  const rows: CardRow[] = [];
  const room = width - INSET * 2 - 2;
  let line: { area: OrgArea; short: boolean }[] = [];
  let left = 0;
  for (const area of areas) {
    const metric = area.metrics[0];
    const read = metric === undefined ? null : reading(metric);
    const said = show.numbers && metric !== undefined && hasNumber(read);
    const number = said ? numberWords(read, metric) : ["", ""];
    const bare = bareOf(look) + textWidth(nameOf(area), 500) + (said ? 5 + textWidth("·", 400) + 5 + textWidth(number[0], 600) + textWidth(number[1], 400) : 0);
    // The name and the number always show; what the number is called goes where there is room.
    const word = said ? textWidth(` ${shortName(metric)}`, 400) + 2 : 0;
    const short = bare + word <= room;
    const wide = Math.min(room, bare + (short ? word : 0));
    if (wide > left || show.every) {
      line = [];
      rows.push({ kind: "areas", pills: line });
      left = room;
    }
    line.push({ area, short });
    left -= wide + INSET;
    if (show.every) for (const extra of area.metrics.slice(1)) rows.push({ kind: "metric", metric: extra });
  }
  return rows;
}

export const rowTall = (row: CardRow): number => (row.kind === "areas" ? LINE : SUB);
export const cardTall = (rows: readonly CardRow[]): number => HEAD + (rows.length === 0 ? 0 : rows.reduce((sum, row) => sum + rowTall(row), FOOT));

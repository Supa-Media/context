/** What a card shows under its title, line by line, and how tall that makes it. Pure, given how wide words are. */
import type { OrgArea, OrgHolder, OrgMetric } from "../model";
import type { OrgProject, OrgProjects } from "../orgProjects";
import type { OrgShow } from "../orgUi";
import { hasNumber, likelyNumber, numberWords, shortName, type Reading } from "../readingWords";
import { FOOT, HEAD, INSET, LINE, RING, SUB } from "./sizes";

export type CardRow =
  | { readonly kind: "wait"; readonly holder: OrgHolder }
  /** How many projects the holder has. Always one line, whatever is known of them. */
  | { readonly kind: "projects"; readonly holder: OrgHolder }
  | { readonly kind: "project"; readonly project: OrgProject }
  | { readonly kind: "more"; readonly count: number }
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

/** How wide a strip is with this number on it, and how much of that is what the number is called. */
function widthOf(area: OrgArea, number: readonly [string, string] | null, { look, nameOf, textWidth }: RowsInput): { bare: number; word: number } {
  const bare = bareOf(look) + textWidth(nameOf(area), 500);
  if (number === null) return { bare, word: 0 };
  // Numbers are drawn with every digit the same width, which is a 4's in the app's font; a 1 measured as itself is
  // too narrow, and the area's name was cut to make up for it.
  const drawn = (text: string, weight: 400 | 600) => textWidth(text.replace(/\d/g, "4"), weight);
  return { bare: bare + 5 + drawn("·", 400) + 5 + drawn(number[0], 600) + drawn(number[1], 400), word: drawn(` ${shortName(area.metrics[0]!)}`, 400) + 2 };
}

/**
 * Which areas share a line is settled by the room a number is likely to need, never by the number itself: numbers come
 * after the chart, and again every few minutes, and a card that grew then moved every card after it (Seyi, 2026-12-26:
 * "the weird animations that move the org chart around"). Once a number is here, only what it is called gives way to it.
 */
export function areaRows(areas: readonly OrgArea[], width: number, input: RowsInput): CardRow[] {
  const { show, reading } = input;
  const room = width - INSET * 2 - 2;
  const lines: { areas: OrgArea[]; rest: readonly OrgMetric[] }[] = [];
  // What the number is called comes late too, so its room is a short word's.
  const word = input.textWidth(" Readings", 400) + 2;
  let left = 0;
  for (const area of areas) {
    const metric = area.metrics[0];
    const { bare } = widthOf(area, show.numbers && metric !== undefined ? likelyNumber(metric) : null, input);
    const wide = Math.min(room, bare + (metric === undefined || !show.numbers ? 0 : word));
    if (wide > left || show.every) {
      lines.push({ areas: [], rest: show.every ? area.metrics.slice(1) : [] });
      left = room;
    }
    lines[lines.length - 1]!.areas.push(area);
    left -= wide + INSET;
  }
  return lines.flatMap(({ areas: line, rest }): CardRow[] => {
    const widths = line.map((area) => {
      const read = area.metrics[0] === undefined ? null : reading(area.metrics[0]);
      return widthOf(area, show.numbers && hasNumber(read) ? numberWords(read, area.metrics[0]!) : null, input);
    });
    let spare = room - widths.reduce((sum, { bare }) => sum + bare + INSET, -INSET);
    const pills = line.map((area, i) => {
      const short = widths[i]!.word <= spare;
      if (short) spare -= widths[i]!.word;
      return { area, short };
    });
    return [{ kind: "areas", pills }, ...rest.map((metric): CardRow => ({ kind: "metric", metric }))];
  });
}

/** The most projects a card names. The rest are in the panel. */
export const NAMED = 5;

/** `first`: the first of the holder's positions, which their projects are named on once. */
export function projectRows(holder: OrgHolder, first: boolean, show: OrgShow, projects: OrgProjects): CardRow[] {
  if (!show.projects) return [];
  const mine = show.titles && first && projects.kind === "ready" ? (projects.of.get(holder.id) ?? []) : [];
  // One left over is named rather than counted: "1 more" would take the same line.
  const named = mine.length > NAMED + 1 ? mine.slice(0, NAMED) : mine;
  return [
    { kind: "projects", holder },
    ...named.map((project): CardRow => ({ kind: "project", project })),
    ...(named.length < mine.length ? [{ kind: "more", count: mine.length - named.length } as const] : []),
  ];
}

/** Whether every card has as many project lines under both, so drawing the newer moves nothing. */
export function sameProjectLines(a: OrgProjects, b: OrgProjects): boolean {
  if (a.kind !== "ready" || b.kind !== "ready") return a.kind !== "ready" && b.kind !== "ready";
  const lines = (projects: typeof a, id: string) => Math.min(projects.of.get(id)?.length ?? 0, NAMED + 1);
  return [...new Set([...a.of.keys(), ...b.of.keys()])].every((id) => lines(a, id) === lines(b, id));
}

export const rowTall = (row: CardRow): number => (row.kind === "areas" ? LINE : SUB);
export const cardTall = (rows: readonly CardRow[]): number => HEAD + (rows.length === 0 ? 0 : rows.reduce((sum, row) => sum + rowTall(row), FOOT));

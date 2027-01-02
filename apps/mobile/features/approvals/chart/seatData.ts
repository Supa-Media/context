import type { AuthorityLink, Chart, Position } from "./projectAuthority";

export type SeatPosition = Position & {
  path?: string;
  etag?: string;
  noteWritable?: boolean;
  handle?: string;
  order?: number;
  aliases?: string[];
};
export type PowerLink = AuthorityLink & { powers?: string[]; grantedBy?: string; positions?: string[] };
export type SeatChart = Omit<Chart, "positions" | "links"> & { positions: SeatPosition[]; links: PowerLink[] };

export type SeatData = {
  chart: SeatChart;
  version: number;
  stale: boolean;
  held: string[];
  cards: Record<string, string>;
  /** The Areas folder's path, which each position's `areas` are under; absent from an older gateway. */
  areasRoot?: string;
};

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

export function readSeatData(body: Record<string, unknown>): SeatData {
  const chart = body.chart as SeatChart | null;
  const version = body.version;
  if (
    typeof version !== "number" ||
    !Number.isInteger(version) ||
    (chart !== null && (!Array.isArray(chart?.positions) || !Array.isArray(chart.links) || !chart.authorizedHumans))
  )
    throw new Error("The workspace returned an unreadable chart.");
  const cards: Record<string, string> = {};
  if (body.cards && typeof body.cards === "object")
    for (const [actor, path] of Object.entries(body.cards as Record<string, unknown>))
      if (typeof path === "string") cards[actor] = path;
  return {
    chart: chart ?? { positions: [], links: [], rules: [], authorizedHumans: {} },
    version,
    stale: body.authorityStale === true,
    held: strings(body.held),
    cards,
    ...(typeof body.areasRoot === "string" && body.areasRoot !== "" ? { areasRoot: body.areasRoot } : {}),
  };
}

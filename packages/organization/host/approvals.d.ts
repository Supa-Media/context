export type Position = {
  id: string;
  title?: string;
  parent?: string | null;
  actor: string | null;
  kind: string;
  areas: string[];
  metrics?: string[];
};
export type AuthorityLink = {
  from: string;
  to: string;
  areas: string[];
  actions: string[];
  exclusions?: string[];
  source?: string;
  grantor?: string;
  expiresAt?: number | string | null;
};
type Rule = { project: string; step: string; area: string; decision: string };
export type Chart = {
  positions: Position[];
  links: AuthorityLink[];
  rules: Rule[];
  authorizedHumans: Record<string, string[]>;
};
export type Organization = {
  chart: Chart | null;
  version: number;
  myPositions: string[];
  reviews?: Review[];
};
export type Review = {
  id: string;
  version: number;
  project: string;
  step: string;
  area: string;
  decision: string;
  status: string;
  reason?: string;
  nextHuman?: string;
  eligible: string[];
  approved: string[];
  delivery?: string;
  deadline?: number;
  subject?: string;
  owner?: string;
  evidence?: string;
  guidance?: { path: string; text: string };
  feedback?: { position: string; outcome: string; reason: string }[];
};
export type Confirmation = { version: number; position: string; outcome: "approve" | "decline" };
export type Vote = {
  id: string;
  expectedVersion: number;
  position: string;
  outcome: Confirmation["outcome"];
  reason: string;
};
export type Request =
  | { action: "chart"; position?: string; offset?: number; seats?: boolean }
  | { action: "owed" }
  | { action: "claim"; id: string }
  | { action: "read"; id: string }
  | { action: "retry"; id: string; expectedVersion: number }
  | ({ action: "vote" } & Vote)
  | { action: "vote"; id: string; position: string; revision: number; outcome: "approve" | "changes" | "decline"; key: string }
  | ({ action: "open" } & Rule)
  | { action: "configure"; chart: Chart; expectedVersion: number };

/** The chart read for seat settings also describes the notes and delegated powers. */
export type SeatData = {
  chart: Omit<Chart, "positions" | "links"> & {
    positions: (Position & {
      path?: string;
      etag?: string;
      noteWritable?: boolean;
      handle?: string;
      order?: number;
      aliases?: string[];
    })[];
    links: (AuthorityLink & { powers?: string[]; grantedBy?: string; positions?: string[] })[];
  };
  version: number;
  stale: boolean;
  held: string[];
  cards: Record<string, string>;
  areasRoot?: string;
};

export function requestAuthority(options: {
  workspaceId: string;
  request: Request;
  url: string;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<Record<string, unknown>>;

/** An unreadable answer throws for settings and returns null for the chart page. */
export function readSeatData(body: Record<string, unknown>): SeatData;
export function positionsFrom(body: unknown): { positions: Position[]; version: number } | null;
export function positionName(position: Position): string;
export function orderedPositions(positions: Position[]): { position: Position; depth: number }[];
export function areaOwners(positions: Position[], area: string): Position[];
export function approvalVote(
  review: Pick<Review, "id" | "version" | "eligible" | "approved">,
  confirmation: Confirmation,
  reason: string,
): Vote | null;
export function personWords(actor: string, people: ReadonlyMap<string, string>): string;
export function holderOf(position: Position, people?: ReadonlyMap<string, string>): string | null;
export function usePeopleNames(): ReadonlyMap<string, string>;

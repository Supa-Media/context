/**
 * Who is in the office, as the approved mockup seats them (Dev2's Supa HQ mockup, Dec 16, 2026: "make sure it looks
 * like the mock"). Pure, so the canvas (`OfficeFloor.web.tsx`) paints only what this decides and a test reads every
 * decision.
 *
 * - **One figure per holder.** A bot or person holding two seats is one figure at one desk, with both seats listed
 *   (Dev2, Dec 16: Bug Basher was drawn twice). A seat nobody holds is an empty desk with its title.
 * - **Names.** A person is their `@handle` from the workspace's members (the chart names them by account), a bot the
 *   name on its card, else its handle in words.
 * - **Desks** are the mockup's: six in the exec suite, six in Engineering, nine in Product and growth, five in
 *   Operations. The exec suite is the people and their assistants (Dev2, Dec 16: "humans and their assistants in the
 *   executive suite"), read from the chart: every seat a person holds, and every seat holding a person's acting power
 *   (the read's `assists`), each person with their assistant at the desk in front. Everyone else works on the floor of
 *   their branch, the floor its head's title or areas name. A full floor sends the rest to another floor with room
 *   (never into the exec suite); past the desks the rest are listed, never dropped.
 * - **Where each stands**: an online bot or any person at its desk, an idle bot in the break room, a paused one in the
 *   lounge, an offline one at its desk faded with its tag on a red swipe, one never started not drawn at all.
 */
import { officeArt } from "@context/organization/host/faces";
import { personWords } from "@context/organization/host/approvals";
import type { OrgLiveBot, OrgLivePosition, OrgLiveSnapshot } from "./officeModel";

// Each holder's look comes from the mockup's art tokens.
const SHIRTS = officeArt.shirts;
const SKINS = officeArt.skins;
const HAIR = officeArt.hair;
const SHELLS = officeArt.shells;

export type CastStatus = "online" | "idle" | "paused" | "offline" | "never" | "vacant";
export type Floor = "exec" | "eng" | "pg" | "ops";
export type Spot = readonly [number, number];

export interface CastMember {
  /** The holder's handle (a person's account id), or `seat:<id>` for a seat nobody holds. */
  id: string;
  name: string;
  kind: "human" | "bot";
  status: CastStatus;
  /** The seats it holds, in chart order; one for an empty desk. */
  seats: OrgLivePosition[];
  working: number;
  waiting: number;
  /** Obligations its seats closed in the last week, when the read says. */
  closed7d: number | null;
  floor: Floor;
  desk: Spot;
  /** Where its figure stands: its desk (`desk` less 0.2), the break room or the lounge. */
  at: Spot;
  look: { shirt: string; skin: string; hair: string } | { shell: string };
}

export interface Cast {
  members: CastMember[];
  /** Holders past the floors' desks. */
  overflow: CastMember[];
  /** Which member sits at each seat id. */
  bySeat: ReadonlyMap<string, string>;
}

/** The mockup's desks, per floor, in the order they fill. */
export const DESKS: Record<Floor, readonly Spot[]> = {
  // Three pairs: a person at the back desk, their assistant at the desk in front.
  exec: [
    [0.6, 0.9],
    [0.6, 2.9],
    [2.5, 0.9],
    [2.5, 2.9],
    [4.4, 0.9],
    [4.4, 2.9],
  ],
  eng: [
    [0.8, 7],
    [3.0, 7],
    [0.8, 9.2],
    [3.0, 9.2],
    [0.8, 11.4],
    [3.0, 11.4],
  ],
  pg: [
    [6.4, 7],
    [8.2, 7],
    [10.0, 7],
    [6.4, 9.2],
    [8.2, 9.2],
    [10.0, 9.2],
    [6.4, 11.4],
    [8.2, 11.4],
    [10.0, 11.4],
  ],
  ops: [
    [13.0, 7],
    [15.4, 7],
    [13.0, 9.2],
    [15.4, 9.2],
    [13.0, 11.4],
  ],
};
/** Where an idle bot takes its coffee, and where a paused one sits, as the mockup places them. */
export const BREAK: readonly Spot[] = [
  [14.1, 2.0],
  [15.3, 2.3],
  [13.9, 3.4],
  [15.2, 3.7],
  [14.6, 4.3],
  [13.5, 4.4],
];
export const LOUNGE: readonly Spot[] = [
  [12.6, 1.0],
  [15.0, 1.2],
  [13.2, 3.2],
  [15.4, 3.4],
];
const FILL_ORDER: readonly Floor[] = ["pg", "eng", "ops"];

/** pos-12 sorts after pos-2; other ids after every numbered one. */
export function seatOrder(id: string): number {
  const match = /^pos-(\d+)$/.exec(id);
  return match === null ? Number.MAX_SAFE_INTEGER : Number(match[1]);
}

const byChart = (a: OrgLivePosition, b: OrgLivePosition) => seatOrder(a.id) - seatOrder(b.id) || a.id.localeCompare(b.id);

/** "grok-bot" → "Grok bot"? No: each word capitalised, as bot names are written: "Grok Bot". */
export function handleWords(handle: string): string {
  const bare = handle.replace(/^@/, "");
  return bare
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * The name the office writes for a seat's holder: a person's `@handle` from the members (`people`, account id to
 * handle), a bot's card name, else words from the handle. A person the members do not list is "Someone outside the
 * workspace", never their account id.
 */
export function holderWords(holder: NonNullable<OrgLivePosition["holder"]>, people: ReadonlyMap<string, string>, bots?: ReadonlyMap<string, OrgLiveBot>): string {
  if (holder.kind === "human") return holder.name && !people.has(holder.handle) ? holder.name : personWords(holder.handle, people);
  return bots?.get(holder.handle)?.name ?? holder.name ?? handleWords(holder.handle);
}

/** Pick one from a list by a key, so a holder keeps its look. */
export function pickBy<T>(list: readonly T[], key: string, salt = 0): T {
  let h = salt;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return list[h % list.length];
}

/** Each seat's branch head: the seat right under the top on its path up, or the seat itself at the top. */
function branches(positions: readonly OrgLivePosition[]): Map<string, OrgLivePosition> {
  const byId = new Map(positions.map((p) => [p.id, p] as const));
  const head = new Map<string, OrgLivePosition>();
  for (const position of positions) {
    let at = position;
    const seen = new Set<string>([at.id]);
    for (;;) {
      const parent = at.parent === null ? undefined : byId.get(at.parent);
      if (parent === undefined || seen.has(parent.id)) break;
      const grand = parent.parent === null ? undefined : byId.get(parent.parent);
      if (grand === undefined || seen.has(grand.id)) {
        // `parent` is the top: `at` heads this branch.
        break;
      }
      seen.add(parent.id);
      at = parent;
    }
    head.set(position.id, at);
  }
  return head;
}

/** The floor a branch head's words name, or null when they name none. */
function floorWords(position: OrgLivePosition): Floor | null {
  const words = [position.title ?? "", position.id, ...position.areas].join(" ").toLowerCase();
  if (/\bcto\b|engineer|devops|architect|infra|developer|quality|security/.test(words)) return "eng";
  if (/product|growth|design|market|social/.test(words)) return "pg";
  if (/operat|\bops\b|finance|people|\bhr\b|legal|admin|filing/.test(words)) return "ops";
  return null;
}

function floorOf(seats: readonly OrgLivePosition[], head: Map<string, OrgLivePosition>): Floor {
  if (seats.some((s) => s.holder?.kind === "human" || (s.assists?.length ?? 0) > 0)) return "exec";
  const position = seats[0];
  const branch = head.get(position.id) ?? position;
  return floorWords(branch) ?? floorWords(position) ?? "pg";
}

/**
 * The exec suite's desks: each person (in chart order) takes a pair, back desk theirs and the front one their first
 * assistant's; the desks left go to the rest in order. Members past the suite's desks are left out, to go elsewhere.
 */
function execDesks(drafts: readonly { id: string; kind: CastMember["kind"]; seats: OrgLivePosition[] }[]): Map<string, Spot> {
  const desks = DESKS.exec;
  const placed = new Map<string, Spot>();
  const free = new Set(desks.map((_, i) => i));
  const take = (id: string, i: number) => {
    placed.set(id, desks[i]);
    free.delete(i);
  };
  const people = drafts.filter((d) => d.kind === "human" && d.seats[0].holder !== null);
  for (let pair = 0; pair < people.length && pair * 2 + 1 < desks.length; pair++) {
    const person = people[pair];
    take(person.id, pair * 2);
    const theirs = new Set(person.seats.map((s) => s.id));
    const helper = drafts.find((d) => !placed.has(d.id) && d.kind === "bot" && d.seats.some((s) => s.assists?.some((id) => theirs.has(id))));
    if (helper) take(helper.id, pair * 2 + 1);
  }
  for (const draft of drafts) {
    if (placed.has(draft.id)) continue;
    const next = [...free][0];
    if (next === undefined) break;
    take(draft.id, next);
  }
  return placed;
}

const LIVE_ORDER: Record<CastStatus, number> = { online: 0, idle: 0, offline: 1, paused: 2, never: 3, vacant: 4 };

/** Lay the cast out on the mockup's floor. `people` names persons by account id; `bots` are the read's bots by handle. */
export function castOffice(snapshot: OrgLiveSnapshot, people: ReadonlyMap<string, string> = new Map()): Cast {
  const positions = [...snapshot.positions].sort(byChart);
  const bots = new Map((snapshot.bots ?? []).map((bot) => [bot.handle, bot] as const));
  const head = branches(positions);
  const groups = new Map<string, OrgLivePosition[]>();
  for (const position of positions) {
    const key = position.holder === null ? `seat:${position.id}` : position.holder.handle;
    groups.set(key, [...(groups.get(key) ?? []), position]);
  }
  const drafts = [...groups.entries()].map(([id, seats]) => {
    const first = seats[0];
    const holder = first.holder;
    const bot = holder === null ? undefined : bots.get(holder.handle);
    const kind: CastMember["kind"] = holder === null ? "bot" : holder.kind;
    const status: CastStatus = holder === null ? "vacant" : holder.kind === "human" ? "online" : (bot?.status ?? holder.status ?? "online");
    const working = seats.reduce((n, s) => n + s.obligations.working, 0);
    const owed = seats.reduce((n, s) => n + s.obligations.waiting, 0);
    // A bot's asks waiting in its mail count as waiting too, until every ask is an obligation.
    const waiting = Math.max(owed, bot?.owed ?? 0);
    const closed = seats.some((s) => s.obligations.closed7d !== undefined) ? seats.reduce((n, s) => n + (s.obligations.closed7d ?? 0), 0) : null;
    const name = holder === null ? (first.title ?? first.id) : holderWords(holder, people, bots);
    const look: CastMember["look"] =
      kind === "human"
        ? { shirt: pickBy(SHIRTS, id), skin: pickBy(SKINS, id, 7), hair: pickBy(HAIR, id, 13) }
        : { shell: pickBy(SHELLS, id) };
    return { id, name, kind, status, seats, working, waiting, closed7d: closed, floor: floorOf(seats, head), look, depth: depthOf(first, positions) };
  });
  // Leads first on each floor, then by the chart's order.
  drafts.sort((a, b) => a.depth - b.depth || LIVE_ORDER[a.status] - LIVE_ORDER[b.status] || byChart(a.seats[0], b.seats[0]));
  const used: Record<Floor, number> = { exec: 0, eng: 0, pg: 0, ops: 0 };
  const members: CastMember[] = [];
  const overflow: CastMember[] = [];
  let breaks = 0;
  let lounge = 0;
  const exec = execDesks([...drafts.filter((d) => d.floor === "exec")].sort((a, b) => byChart(a.seats[0], b.seats[0])));
  used.exec = DESKS.exec.length;
  for (const { depth: _depth, ...draft } of drafts) {
    const suite = exec.get(draft.id);
    let floor: Floor | undefined = suite !== undefined ? "exec" : draft.floor !== "exec" && used[draft.floor] < DESKS[draft.floor].length ? draft.floor : FILL_ORDER.find((f) => used[f] < DESKS[f].length);
    if (floor === undefined) {
      overflow.push({ ...draft, desk: [0, 0], at: [0, 0] });
      continue;
    }
    const desk = suite ?? DESKS[floor][used[floor]++];
    const home: Spot = [desk[0] - 0.2, desk[1] - 0.2];
    const at: Spot = draft.status === "idle" ? BREAK[breaks++ % BREAK.length] : draft.status === "paused" ? LOUNGE[lounge++ % LOUNGE.length] : home;
    members.push({ ...draft, floor, desk, at });
  }
  const bySeat = new Map<string, string>();
  for (const member of [...members, ...overflow]) for (const seat of member.seats) bySeat.set(seat.id, member.id);
  return { members, overflow, bySeat };
}

function depthOf(position: OrgLivePosition, positions: readonly OrgLivePosition[]): number {
  const byId = new Map(positions.map((p) => [p.id, p] as const));
  let depth = 0;
  let at: OrgLivePosition | undefined = position;
  const seen = new Set<string>();
  while (at !== undefined && at.parent !== null && !seen.has(at.id)) {
    seen.add(at.id);
    at = byId.get(at.parent);
    if (at !== undefined) depth++;
  }
  return depth;
}

/** "2 / 5": working and waiting, as the meter writes it. */
export function meterWords(member: Pick<CastMember, "working" | "waiting">): string {
  return `${member.working} / ${member.waiting}`;
}

/** What a screen reader hears for a member, and the tag's status word. */
export function memberWords(member: CastMember): string {
  const seats = member.seats.map((s) => s.title ?? s.id).join(" and ");
  if (member.status === "vacant") return `${seats}, nobody holds it`;
  const state =
    member.status === "offline" ? ", offline" : member.status === "paused" ? ", paused" : member.status === "idle" ? ", idle" : member.status === "never" ? ", not started" : "";
  return `${member.name}${state}, ${seats}: ${member.working} working, ${member.waiting} waiting`;
}

/** The tag over a figure: its name, and its state when that is not the plain case. */
export function tagWords(member: CastMember): string {
  if (member.status === "vacant") return `${member.name}, vacant`;
  if (member.status === "offline") return `${member.name}, offline`;
  if (member.status === "paused") return `${member.name}, paused`;
  if (member.status === "never") return `${member.name}, not started`;
  return member.name;
}

/** What a figure says now and then, from what the read knows (the mockup's speech bubbles). */
export function sayings(member: CastMember): string[] {
  const out: string[] = [];
  if (member.waiting > 0) out.push(member.waiting === 1 ? "1 ask waiting" : `${member.waiting} asks waiting`);
  if (member.working > 0) out.push(`Working on ${member.working}`);
  if (member.status === "offline") out.push("Offline, missing check-ins");
  if (member.status === "idle") out.push("Coffee break");
  if (member.seats.length > 1) out.push(`Also ${member.seats[1].title ?? member.seats[1].id}`);
  return out;
}

/** The bottleneck: the bot with most waiting (the slower one on a tie), and the next worst. */
export interface CastBottleneck {
  member: CastMember;
  /** Done an hour over the last week, or null when the read does not say. */
  perHour: number | null;
  next: CastMember | null;
}

export function castBottleneck(cast: Cast): CastBottleneck | null {
  const rate = (m: CastMember) => (m.closed7d === null ? null : m.closed7d / (7 * 24));
  const rows = [...cast.members, ...cast.overflow].filter((m) => m.kind === "bot" && m.status !== "vacant" && m.waiting > 0);
  rows.sort((a, b) => b.waiting - a.waiting || (rate(a) ?? 0) - (rate(b) ?? 0) || a.id.localeCompare(b.id));
  if (rows.length === 0) return null;
  return { member: rows[0], perHour: rate(rows[0]), next: rows[1] ?? null };
}

/** The line under the bottleneck's name, short enough to fit the card: how long its queue takes, and who is next. */
export function bottleneckLine(found: CastBottleneck): string {
  const { member, perHour, next } = found;
  const pace =
    perHour === null
      ? "Done rate not known yet."
      : perHour === 0
        ? "Cleared nothing this week."
        : `Needs ${member.waiting / perHour < 1 ? "under an hour" : `${Math.round(member.waiting / perHour)}h`} to clear at this pace.`;
  return next === null ? pace : `${pace} Next: ${next.name}, ${next.waiting} waiting.`;
}

/** The rate as the card writes it: "0.4", "under 0.1", "0", or "–" when not known. */
export function rateFigure(perHour: number | null): string {
  if (perHour === null) return "–";
  if (perHour === 0) return "0";
  if (perHour < 0.1) return "under 0.1";
  return perHour >= 10 ? perHour.toFixed(0) : perHour.toFixed(1);
}

/** Counts for the "real org" card: bots online, paused, offline and not started. */
export function botCounts(cast: Cast): { online: number; paused: number; offline: number; never: number } {
  const all = [...cast.members, ...cast.overflow].filter((m) => m.kind === "bot" && m.status !== "vacant");
  return {
    online: all.filter((m) => m.status === "online" || m.status === "idle").length,
    paused: all.filter((m) => m.status === "paused").length,
    offline: all.filter((m) => m.status === "offline").length,
    never: all.filter((m) => m.status === "never").length,
  };
}

/** The seats with something waiting, most first, for "Open obligations by seat". */
export function seatsWaiting(cast: Cast, count = 7): { seat: OrgLivePosition; holder: CastMember; waiting: number }[] {
  const rows: { seat: OrgLivePosition; holder: CastMember; waiting: number }[] = [];
  for (const member of [...cast.members, ...cast.overflow]) {
    if (member.status === "vacant" || member.waiting === 0) continue;
    // A holder's waiting is per holder (asks reach a bot, not a seat): shown on its first seat.
    rows.push({ seat: member.seats[0], holder: member, waiting: member.waiting });
  }
  return rows.sort((a, b) => b.waiting - a.waiting || byChart(a.seat, b.seat)).slice(0, count);
}

/** Mail of the last day between two members, newest first, as pairs of member ids for the envelopes to fly. */
export function mailPairs(snapshot: OrgLiveSnapshot, cast: Cast, count = 30): [string, string][] {
  const out: [string, string][] = [];
  for (const mail of [...snapshot.mail].sort((a, b) => b.at - a.at)) {
    if (out.length >= count) break;
    if (mail.from === null) continue;
    const from = cast.bySeat.get(mail.from);
    const to = cast.bySeat.get(mail.to);
    if (from === undefined || to === undefined || from === to) continue;
    out.push([from, to]);
  }
  return out;
}


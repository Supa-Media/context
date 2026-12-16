/**
 * The live office, as data: which desk each position gets, who is at it, who
 * is on a break, and which mail is in the air. Pure, so the drawing
 * (`OfficeView.tsx`) only paints what this decides and a test can read every
 * decision.
 *
 * The input is the live org read (`POST /@<slug>/files/org-live`), typed here
 * by its shape. Times are epoch ms. Humans carry a handle only: there is no
 * human status, so a person is drawn at their desk.
 *
 * Where everyone goes (Dev2's office mockup, Dec 16, 2026):
 * - an online bot, or any person, sits at its desk;
 * - an idle or paused bot is in the break room, its desk left empty;
 * - an offline bot stays at a dark desk with a red tag;
 * - a bot never started, or a seat nobody holds, is an empty desk with plain words.
 */

export type OrgLiveStatus = "online" | "idle" | "paused" | "offline" | "never";

export interface OrgLivePosition {
  id: string;
  title: string | null;
  areas: readonly string[];
  parent: string | null;
  holder: null | { handle: string; kind: "human" | "bot"; status?: OrgLiveStatus };
  obligations: {
    open: number;
    working: number;
    waiting: number;
    overdue: number;
    /** Obligations this seat closed in the last seven days, when the read carries it. */
    closed7d?: number;
  };
}

export interface OrgLiveMail {
  from: string | null;
  to: string;
  at: number;
}

/** The live org read, when the workspace is served from its object. */
export interface OrgLiveSnapshot {
  at: number;
  positions: readonly OrgLivePosition[];
  mail: readonly OrgLiveMail[];
}

/** A vote in the meeting room. Not in the live read yet; drawn when given. */
export interface OfficeVote {
  id: string;
  subject: string;
  yes: number;
  needed: number;
}

/** What a press on the office opens: a desk is its position, a figure is its holder. */
export type OfficeSelection = { kind: "position"; id: string } | { kind: "actor"; id: string };

export type Zone = "exec" | "meet" | "brk" | "eng" | "product" | "ops";

/** Where a holder is, and how the desk and the tag read. */
export type Presence = "desk" | "break" | "offline" | "empty";

export interface Desk {
  position: OrgLivePosition;
  zone: Exclude<Zone, "meet" | "brk">;
  /** The desk's back corner on the floor grid. */
  at: readonly [number, number];
  presence: Presence;
  /** Where the holder's figure stands, or null when nobody is drawn. */
  figure: readonly [number, number] | null;
  /** The words on the tag: the holder, and why when it is not the plain case. */
  tag: string;
  tone: "plain" | "paused" | "offline" | "quiet";
  /** The words a screen reader hears for the desk. */
  label: string;
}

export interface MailFlight {
  from: readonly [number, number];
  to: readonly [number, number];
  key: string;
}

export interface OfficePlan {
  desks: Desk[];
  /** Seats that did not fit on the floor; listed, never dropped silently. */
  overflow: OrgLivePosition[];
  mail: MailFlight[];
}

/** The floor: 18 tiles across, 14 deep. The top band holds the suite and the two rooms, the bottom the three floors. */
export const GRID = { w: 18, d: 14 } as const;

/** Each zone's rectangle on the grid: [i0, j0, i1, j1]. */
export const ZONES: Record<Zone, readonly [number, number, number, number]> = {
  exec: [0, 0, 6, 5],
  meet: [6, 0, 12, 5],
  brk: [12, 0, 18, 5],
  eng: [0, 6, 6, 14],
  product: [6, 6, 12, 14],
  ops: [12, 6, 18, 14],
};

/** Desk spots per working zone, in reading order, relative to the zone's corner. */
const DESK_SPOTS: Record<Desk["zone"], readonly (readonly [number, number])[]> = {
  // Two tiles apart along i and 1.8 along j: far enough that two neighbours' name tags never overlap on screen.
  exec: grid([0.6, 2.6, 4.6], [0.8, 2.6]),
  eng: grid([0.6, 2.6, 4.6], [0.6, 2.4, 4.2, 6.0]),
  product: grid([0.6, 2.6, 4.6], [0.6, 2.4, 4.2, 6.0]),
  ops: grid([0.6, 2.6, 4.6], [0.6, 2.4, 4.2, 6.0]),
};

/** Where a figure on a break stands, in the break room. */
const BREAK_SPOTS: readonly (readonly [number, number])[] = [
  [13.6, 1.6],
  [14.8, 3.4],
  [16.4, 3.6],
  [13.4, 3.8],
  [15.6, 2.2],
  [17.0, 1.4],
  [14.2, 2.6],
  [16.2, 2.6],
];

/** How many recent mails fly at once; more is noise. */
export const MAIL_SHOWN = 8;
/** How recent a mail must be to fly: the last hour. */
export const MAIL_WINDOW_MS = 60 * 60 * 1000;

function grid(xs: readonly number[], ys: readonly number[]): [number, number][] {
  return ys.flatMap((y) => xs.map((x) => [x, y] as [number, number]));
}

/** Which floor a position works on, read off its first area. No area, or no parent, is the exec suite. */
export function zoneFor(position: Pick<OrgLivePosition, "areas" | "parent">): Desk["zone"] {
  const area = (position.areas[0] ?? "").toLowerCase();
  if (/eng|devops|architect|infra|build|code|security|privacy|speed/.test(area)) return "eng";
  if (/oper|ops|finance|hr|people|legal|admin/.test(area)) return "ops";
  if (/product|growth|design|app|web|tex|capabilit|market|social/.test(area)) return "product";
  if (area === "" || /company|exec|top|ceo|founder|board/.test(area) || position.parent === null) return "exec";
  return "product";
}

/** A holder's handle as the office writes it: no leading @. */
export function holderName(handle: string): string {
  return handle.replace(/^@/, "");
}

function presenceOf(position: OrgLivePosition): { presence: Presence; tag: string; tone: Desk["tone"]; why: string } {
  const holder = position.holder;
  const seat = position.title ?? position.id;
  if (holder === null) return { presence: "empty", tag: `${seat}, vacant`, tone: "quiet", why: "nobody holds it" };
  const name = holderName(holder.handle);
  if (holder.kind === "human") return { presence: "desk", tag: name, tone: "plain", why: "at their desk" };
  switch (holder.status) {
    case "idle":
      return { presence: "break", tag: `${name}, idle`, tone: "plain", why: "idle, in the break room" };
    case "paused":
      return { presence: "break", tag: `${name}, paused`, tone: "paused", why: "paused, in the break room" };
    case "offline":
      return { presence: "offline", tag: `${name}, offline`, tone: "offline", why: "offline, missing check-ins" };
    case "never":
      return { presence: "empty", tag: `${name}, not started`, tone: "quiet", why: "not started" };
    default:
      return { presence: "desk", tag: name, tone: "plain", why: "online, at its desk" };
  }
}

/** The load words a meter stands for: "2 working, 3 waiting", or "Nothing owed". */
export function loadWords(obligations: OrgLivePosition["obligations"]): string {
  const { working, waiting } = obligations;
  if (working === 0 && waiting === 0) return "Nothing owed";
  return `${working} working, ${waiting} waiting`;
}

/** Lay the office out: a desk for every position that fits, a break spot for every bot on a break, and the recent mail. */
export function planOffice(snapshot: OrgLiveSnapshot): OfficePlan {
  const used: Record<Desk["zone"], number> = { exec: 0, eng: 0, product: 0, ops: 0 };
  const desks: Desk[] = [];
  const overflow: OrgLivePosition[] = [];
  let breaks = 0;
  const ordered = [...snapshot.positions].sort((a, b) => positionOrder(a.id) - positionOrder(b.id) || a.id.localeCompare(b.id));
  for (const position of ordered) {
    const zone = zoneFor(position);
    const spots = DESK_SPOTS[zone];
    if (used[zone] >= spots.length) {
      overflow.push(position);
      continue;
    }
    const spot = spots[used[zone]++];
    const [zi, zj] = ZONES[zone];
    const at = [zi + spot[0], zj + spot[1]] as const;
    const state = presenceOf(position);
    let figure: Desk["figure"] = null;
    if (state.presence === "desk" || state.presence === "offline") figure = [at[0] + 0.5, at[1] + 1.35];
    if (state.presence === "break") figure = BREAK_SPOTS[breaks++ % BREAK_SPOTS.length];
    const seat = position.title ?? position.id;
    const holder = position.holder === null ? "vacant" : holderName(position.holder.handle);
    desks.push({
      position,
      zone,
      at,
      presence: state.presence,
      figure,
      tag: state.tag,
      tone: state.tone,
      label: `${seat}: ${holder}, ${state.why}. ${loadWords(position.obligations)}.`,
    });
  }
  return { desks, overflow, mail: flights(snapshot, desks) };
}

/** pos-12 sorts after pos-2. */
function positionOrder(id: string): number {
  const match = /^pos-(\d+)$/.exec(id);
  return match === null ? Number.MAX_SAFE_INTEGER : Number(match[1]);
}

/** The newest mail of the last hour between two desks on the floor, sender to recipient. */
function flights(snapshot: OrgLiveSnapshot, desks: readonly Desk[]): MailFlight[] {
  const where = new Map(desks.map((desk) => [desk.position.id, desk.at] as const));
  const out: MailFlight[] = [];
  const recent = [...snapshot.mail].filter((mail) => snapshot.at - mail.at <= MAIL_WINDOW_MS).sort((a, b) => b.at - a.at);
  for (const mail of recent) {
    if (out.length >= MAIL_SHOWN) break;
    if (mail.from === null || mail.from === mail.to) continue;
    const from = where.get(mail.from);
    const to = where.get(mail.to);
    if (from === undefined || to === undefined) continue;
    out.push({ from: [from[0] + 0.5, from[1] + 0.5], to: [to[0] + 0.5, to[1] + 0.5], key: `${mail.from}>${mail.to}@${mail.at}` });
  }
  return out;
}

/** The busiest seats, for the list beside the office: most owed first, nothing-owed left out. */
export function mostLoaded(snapshot: OrgLiveSnapshot, count = 5): OrgLivePosition[] {
  return [...snapshot.positions]
    .filter((p) => p.obligations.working + p.obligations.waiting > 0)
    .sort(
      (a, b) =>
        b.obligations.working + b.obligations.waiting - (a.obligations.working + a.obligations.waiting) ||
        b.obligations.waiting - a.obligations.waiting ||
        a.id.localeCompare(b.id),
    )
    .slice(0, count);
}

/** One look per holder, picked from its handle, so a figure keeps its clothes. */
export function pick<T>(list: readonly T[], key: string): T {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return list[h % list.length];
}

/** The seat holding the most up: the bottleneck card's subject. */
export interface Bottleneck {
  position: OrgLivePosition;
  waiting: number;
  /** Obligations it closes an hour, averaged over the last week; null when the read does not say. */
  perHour: number | null;
}

/**
 * The bottleneck: the held seat with the most waiting on it (working breaks a tie), or null when nobody has
 * anything waiting. Its rate is the last week's closed obligations over the week's hours.
 */
export function bottleneck(snapshot: OrgLiveSnapshot): Bottleneck | null {
  const held = snapshot.positions.filter((p) => p.holder !== null && p.obligations.waiting > 0);
  if (held.length === 0) return null;
  const top = [...held].sort(
    (a, b) => b.obligations.waiting - a.obligations.waiting || b.obligations.working - a.obligations.working || a.id.localeCompare(b.id),
  )[0];
  const closed = top.obligations.closed7d;
  return { position: top, waiting: top.obligations.waiting, perHour: closed === undefined ? null : closed / (7 * 24) };
}

/** The bottleneck's rate in words: "About 0.4 done an hour this week", "None done this week", or that it is not known. */
export function rateWords(perHour: number | null): string {
  if (perHour === null) return "Done per hour not known yet";
  if (perHour === 0) return "None done this week";
  if (perHour < 0.1) return "Under 0.1 done an hour this week";
  return `About ${perHour.toFixed(1)} done an hour this week`;
}

/** One line of the office feed: who mailed whom, and how long ago. */
export interface FeedLine {
  key: string;
  words: string;
  ago: string;
}

/** How long ago, in plain words: "Just now", "4 min ago", "2 h ago". */
export function agoWords(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ago`;
}

/** The office feed: the newest mail between seats, named by who holds them (or the seat when nobody does). */
export function recentMail(snapshot: OrgLiveSnapshot, count = 5): FeedLine[] {
  const byId = new Map(snapshot.positions.map((p) => [p.id, p] as const));
  const nameOf = (id: string | null) => {
    if (id === null) return "Someone outside";
    const position = byId.get(id);
    if (position === undefined) return id;
    return position.holder === null ? (position.title ?? position.id) : holderName(position.holder.handle);
  };
  return [...snapshot.mail]
    .sort((a, b) => b.at - a.at)
    .slice(0, count)
    .map((mail) => ({ key: `${mail.from}>${mail.to}@${mail.at}`, words: `${nameOf(mail.from)} to ${nameOf(mail.to)}`, ago: agoWords(snapshot.at - mail.at) }));
}

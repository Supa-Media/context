/**
 * The Organization app's one picture of a workspace (`/org/<workspace>`): its positions, who holds each, what waits on
 * them, and the areas each position runs with their metrics. Everything the app draws, the chart, the office, the panel
 * and the list on the left, reads this; an edit held back from publishing is this with the edit applied (`edits.ts`).
 *
 * The notes stay the source of truth: a position is its `about.md`, an area is its folder and `about.md`, a metric is a
 * line in that note and, where one has its name, a metric note. Pure.
 */
import { workspaceMetricFor, type MetricNote } from "../../files/data/metrics";
import { areaTitle } from "../../files/folderPage/noteLines";
import { AREA_KEY, type AreaReader } from "../../files/folderPage/areaSeat";
import { AREAS } from "../../files/folderPage/areasHere";
import { metricKey, metricLine, metricsOf, type Metric } from "../../files/data/metricLines";
import type { ListNote, PropertyValue } from "../../files/listBlock/model";
import { ABOUT_NOTE, baseName } from "../../files/paths";
import type { OrgLiveSnapshot } from "../office/officeModel";
import { personWords } from "../page/people";
import type { SeatPosition } from "../settings/seatSettings";

/** Who holds a position. `id` is the position note's `actor:`; `name` is how they are written here. */
export interface OrgHolder {
  readonly id: string;
  readonly name: string;
  readonly kind: "human" | "bot";
}

/** What waits on one holder, over every position they hold. */
export interface OrgLoad {
  readonly open: number;
  readonly overdue: number;
  /** Answered in the last seven days. */
  readonly closed7d: number;
  /** When the oldest open ask was asked (epoch ms); null when nothing is open or the read does not say. */
  readonly oldestAt: number | null;
  /** A bot that read, answered or closed something of its own in the last half hour. */
  readonly active: boolean;
}

export interface OrgSeat {
  /** Its permanent id (`pos-4`), or for one not published yet the folder name it will have. */
  readonly id: string;
  readonly title: string;
  readonly holder: OrgHolder | null;
  /** The position it reports to; null at the top. */
  readonly parent: string | null;
  /** Its place among the positions beside it, where somebody has put them in order. */
  readonly order: number | null;
  /** Its note, and the version read; null for one not published yet. */
  readonly path: string | null;
  readonly etag: string | null;
  readonly writable: boolean;
}

export interface OrgMetric {
  /** Stable while it is edited: the area it was read in and its name there. */
  readonly id: string;
  readonly name: string;
  /** What it goes by on the chart beside its number (`short:` in its note); "" uses its name. */
  readonly short: string;
  /** As written: `at least 100`. Null when none is set. */
  readonly target: string | null;
  /** A target somebody proposed and nobody agreed: drawn without a verdict. */
  readonly proposed: boolean;
  /** The metric note it is worked out in; null where no note has its name. */
  readonly note: string | null;
  readonly formula: string;
  readonly every: string;
}

export interface OrgArea {
  /** The folder it was read at. Kept while it is renamed or moved in a draft; `new:<n>` for one not published yet. */
  readonly id: string;
  readonly name: string;
  /** The area it is inside; null at the top level. The whole workspace's own area (`root`) is nobody's parent. */
  readonly parent: string | null;
  /** The position that runs it; null when no position does. */
  readonly seat: string | null;
  readonly order: number | null;
  /** The first is its main metric; the rest support it. */
  readonly metrics: readonly OrgMetric[];
  /** Its note's first words, for the panel. */
  readonly about: string;
  /** What its note said when it was read (`areaSaid`), so Publish can tell that somebody changed it since. */
  readonly said: string;
}

export interface OrgModel {
  readonly seats: readonly OrgSeat[];
  readonly areas: readonly OrgArea[];
  /** The Areas folder's path: an area with this id is the whole workspace's, held by the top position. */
  readonly root: string;
  /** Every area folder with a note as read, drawn or not, in lower case: a new or moved area can't take one of these. */
  readonly folders: readonly string[];
  /** Positions that run an area whose note was not read here, so what taking them away would leave behind is unknown. */
  readonly unread: readonly string[];
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const orderOf = (value: unknown): number | null => {
  const n = typeof value === "number" ? value : Number.parseFloat(text(value));
  return Number.isFinite(n) ? n : null;
};

/** What an area's note says of the lines this app writes, the same however it was spelled. */
export const areaSaid = (props: Readonly<Record<string, PropertyValue>>): string =>
  JSON.stringify([metricsOf(props).map(metricLine), text(props.position), text(props.order)]);
/** The same for a metric's own note. */
export const metricSaid = (metric: Pick<OrgMetric, "name" | "formula" | "every"> & { readonly short?: string }): string =>
  JSON.stringify([metricKey(metric.name), metric.short ?? "", metric.formula, metric.every]);

/** By the order somebody gave them, then by name; anything without one after those with one. */
export function inOrder<T extends { readonly order: number | null; readonly id: string }>(list: readonly T[], name: (item: T) => string): T[] {
  return [...list].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || name(a).localeCompare(name(b)) || a.id.localeCompare(b.id));
}

export interface ModelInput {
  readonly positions: readonly SeatPosition[];
  readonly root: string;
  /** Every area's `about.md`; empty while they are read, or where they can't be. */
  readonly notes: readonly ListNote[];
  readonly metrics: readonly MetricNote[];
  /** Account id to `@handle`. */
  readonly people: ReadonlyMap<string, string>;
  /** The office's live read: bots' own names. */
  readonly live: OrgLiveSnapshot | null;
  /** The Areas app; null draws positions alone. Absent, it is this build's. */
  readonly app?: AreaReader | null;
}

function holderOf(position: SeatPosition, input: ModelInput): OrgHolder | null {
  const actor = position.actor?.trim();
  if (!actor) return null;
  if (position.kind === "human") return { id: actor, kind: "human", name: input.people.get(actor) ?? (text(position.handle) || personWords(actor, input.people)) };
  const held = input.live?.positions.find((each) => each.holder?.handle === actor)?.holder;
  return { id: actor, kind: "bot", name: held?.name ?? areaTitle(actor.replace(/^@/, "")) };
}

/** An area's metric with what its own note adds: the short name, the formula and how often it is read. */
export function metricFrom(area: string, metric: Metric, notes: readonly MetricNote[]): OrgMetric {
  const note = workspaceMetricFor(metric.name, notes);
  return {
    id: `${area}#${metric.name}`,
    name: metric.name,
    short: note?.short ?? "",
    target: metric.target,
    proposed: metric.proposed === true,
    note: note?.path ?? null,
    formula: note?.formula ?? "",
    every: note?.every ?? "",
  };
}

export function buildModel(input: ModelInput): OrgModel {
  const { positions, root, notes, app = AREAS } = input;
  const ids = new Set(positions.map((position) => position.id));
  const seats = positions.map((position): OrgSeat => ({
    id: position.id,
    title: text(position.title) || position.id,
    holder: holderOf(position, input),
    parent: position.parent && ids.has(position.parent) && position.parent !== position.id ? position.parent : null,
    order: position.order ?? null,
    path: position.path ?? null,
    etag: position.etag ?? null,
    writable: position.noteWritable === true,
  }));
  const holder = new Map<string, string>();
  for (const position of positions) for (const area of position.areas) if (!holder.has(area)) holder.set(area, position.id);
  const abouts = new Map(notes.filter((note) => note.path.endsWith(`/${ABOUT_NOTE}`)).map((note) => [note.path.slice(0, -ABOUT_NOTE.length - 1), note]));
  const said = (folder: string) => text(abouts.get(folder)?.properties[AREA_KEY]).toLowerCase();
  // An area whose only seat line is its `position:` is one too, though `isArea` does not know it (`organization/page/orgAreas.ts`).
  const drawn = app === null ? [] : [...abouts.keys()].filter(
    (folder) => folder.startsWith(`${root}/`) && (app.isArea(folder, root, notes) || (said(folder) !== "false" && said(folder) !== "no" && holder.has(folder.slice(root.length + 1)))),
  );
  const areas = new Set(drawn);
  const above = (folder: string): string | null => {
    for (let at = folder.lastIndexOf("/"); at > root.length; at = folder.lastIndexOf("/", at - 1)) if (areas.has(folder.slice(0, at))) return folder.slice(0, at);
    return null;
  };
  const tops = seats.filter((seat) => seat.parent === null);
  const make = (folder: string, seat: string | null): OrgArea => ({
    id: folder,
    name: folder === root ? "" : areaTitle(baseName(folder)),
    parent: folder === root ? null : above(folder),
    seat,
    order: orderOf(abouts.get(folder)?.properties.order),
    metrics: (app?.seatOf(folder, root, notes).metrics ?? []).map((metric) => metricFrom(folder, metric, input.metrics)),
    about: abouts.get(folder)?.lede?.trim() ?? "",
    said: areaSaid(abouts.get(folder)?.properties ?? {}),
  });
  const whole = make(root, holder.get("") ?? (tops.length === 1 ? tops[0]!.id : null));
  return {
    seats,
    root,
    folders: [...abouts.keys()].map((folder) => folder.toLowerCase()),
    unread: positions.filter((position) => position.areas.some((area) => area !== "" && !abouts.has(`${root}/${area}`))).map((position) => position.id),
    areas: [...(whole.metrics.length > 0 ? [whole] : []), ...drawn.map((folder) => make(folder, holder.get(folder.slice(root.length + 1)) ?? null))],
  };
}

/* ------------------------------- reading it ------------------------------- */

export const seatIn = (model: OrgModel, id: string | null): OrgSeat | null => model.seats.find((seat) => seat.id === id) ?? null;
export const areaIn = (model: OrgModel, id: string | null): OrgArea | null => model.areas.find((area) => area.id === id) ?? null;
export function metricIn(model: OrgModel, id: string | null): { area: OrgArea; metric: OrgMetric } | null {
  for (const area of model.areas) for (const metric of area.metrics) if (metric.id === id) return { area, metric };
  return null;
}
/** The top position: the first with nobody above it. */
export const topSeat = (model: OrgModel): OrgSeat | null => inOrder(model.seats.filter((seat) => seat.parent === null), (seat) => seat.title).sort((a, b) => under(model, b.id).length - under(model, a.id).length)[0] ?? null;
/** The positions that report to `id`; null gives the tops. */
export const reports = (model: OrgModel, id: string | null): OrgSeat[] => inOrder(model.seats.filter((seat) => seat.parent === id), (seat) => seat.title);
/** Everyone below `id`, at any depth. A loop in the notes never hangs it. */
export function under(model: OrgModel, id: string): OrgSeat[] {
  const seen = new Set([id]);
  const walk = (at: string): OrgSeat[] => reports(model, at).flatMap((seat) => (seen.has(seat.id) ? [] : (seen.add(seat.id), [seat, ...walk(seat.id)])));
  return walk(id);
}
/** `id` and the positions above it, the top first. */
export function chainOf(model: OrgModel, id: string): OrgSeat[] {
  const out: OrgSeat[] = [];
  for (let seat = seatIn(model, id); seat !== null && !out.includes(seat); seat = seatIn(model, seat.parent)) out.unshift(seat);
  return out;
}
export const seatsHeldBy = (model: OrgModel, holder: string): OrgSeat[] => model.seats.filter((seat) => seat.holder?.id === holder);
export const areasRunBy = (model: OrgModel, seat: string): OrgArea[] => inOrder(model.areas.filter((area) => area.seat === seat), (area) => area.name);
export const areasInside = (model: OrgModel, area: string | null): OrgArea[] =>
  inOrder(model.areas.filter((each) => each.id !== model.root && each.parent === (area === model.root ? null : area)), (each) => each.name);
export function allInside(model: OrgModel, area: string): OrgArea[] {
  return areasInside(model, area).flatMap((each) => [each, ...allInside(model, each.id)]);
}
/** What an area is called; `workspace` names the whole one. */
export const areaName = (model: OrgModel, area: OrgArea, workspace: string): string => (area.id === model.root ? workspace : area.name);

/* -------------------------------- what waits -------------------------------- */

/** Each holder's asks, added up over the positions they hold: one person has one pile. */
export function loads(live: OrgLiveSnapshot | null): Map<string, OrgLoad> {
  const out = new Map<string, OrgLoad>();
  for (const position of live?.positions ?? []) {
    if (position.holder === null) continue;
    const was = out.get(position.holder.handle) ?? { open: 0, overdue: 0, closed7d: 0, oldestAt: null, active: false };
    const { open, overdue, closed7d = 0, oldestAt = null } = position.obligations;
    out.set(position.holder.handle, {
      open: was.open + open,
      overdue: was.overdue + overdue,
      closed7d: was.closed7d + closed7d,
      oldestAt: was.oldestAt === null ? oldestAt : oldestAt === null ? was.oldestAt : Math.min(was.oldestAt, oldestAt),
      // The read calls a quiet bot with nothing owed idle, so one that is online is at work.
      active: position.holder.status === "online",
    });
  }
  return out;
}

/** What is usual here: the middle of what waits on each holder. */
export function usualLoad(all: ReadonlyMap<string, OrgLoad>): number {
  const open = [...all.values()].map((load) => load.open).sort((a, b) => a - b);
  if (open.length === 0) return 0;
  const middle = open.length / 2;
  return Math.round(open.length % 2 === 1 ? open[Math.floor(middle)]! : (open[middle - 1]! + open[middle]!) / 2);
}

/** Twice what is usual, and enough to be a pile. */
export const isBusy = (load: OrgLoad | undefined, usual: number): boolean => load !== undefined && load.open >= Math.max(4, usual * 2);
/** Nothing waits on them and they are not at work either: a break. */
export const isResting = (load: OrgLoad | undefined): boolean => load?.open === 0 && !load.active;

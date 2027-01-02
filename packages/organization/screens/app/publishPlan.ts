/**
 * What publishing writes: the difference between the organization as read and as it should be, one write for each note
 * however many edits touched it. Pure: `usePublish.ts` carries the steps out, in this order.
 *
 * - A position is its `about.md` in `organization/positions/`; one that is removed goes to the trash with its folder.
 * - An area taken off the chart keeps its folder and every note in it: its `about.md` says `area: false`, so putting it
 *   back is one line. A renamed or moved area is its folder, renamed or moved.
 */
import { AREA_KEY } from "@context/organization/host/areas";
import { metricLine } from "@context/organization/host/data";
import { setNoteProperty } from "@context/organization/host/notes";
import { ABOUT_NOTE } from "@context/organization/host/places";
import { metricSaid, type OrgArea, type OrgMetric, type OrgModel, type OrgSeat } from "./model";

export type Fields = Readonly<Record<string, string | null>>;
export type Change = readonly [key: string, value: string | readonly string[] | null];

export type PublishStep =
  /** A new position's note. */
  | { readonly kind: "seat.create"; readonly path: string; readonly fields: Fields; readonly says: string }
  /** Lines of a position's note, against the version read. */
  | { readonly kind: "seat.write"; readonly path: string; readonly etag: string; readonly fields: Fields; readonly says: string }
  /** A new area's note, at a path nothing has yet. */
  | { readonly kind: "area.create"; readonly path: string; readonly changes: readonly Change[]; readonly says: string }
  /** Lines of an area's or a metric's note, against what it said (`areaSaid`, `metricSaid`) when it was read. */
  | { readonly kind: "props"; readonly of: "area" | "metric"; readonly path: string; readonly changes: readonly Change[]; readonly was: string; readonly says: string }
  | { readonly kind: "move"; readonly from: string; readonly to: string; readonly says: string }
  | { readonly kind: "trash"; readonly path: string; readonly says: string };

const seatFields = (was: OrgSeat | undefined, now: OrgSeat): Record<string, string | null> => {
  const out: Record<string, string | null> = {};
  if (was === undefined || was.title !== now.title) out.title = now.title;
  if ((was?.holder?.id ?? null) !== (now.holder?.id ?? null)) {
    out.actor = now.holder?.id ?? null;
    // A vacant seat stays the kind it was: that says who it is for.
    if (now.holder !== null && now.holder.kind !== was?.holder?.kind) out.kind = now.holder.kind;
    // `holder:` names a person beside their account id; the last holder's must never name the next.
    if (now.holder?.kind === "human" && now.holder.name.startsWith("@")) out.holder = now.holder.name;
    else if (was?.holder?.kind === "human") out.holder = null;
  }
  if ((was?.parent ?? null) !== now.parent) out.reports_to = now.parent;
  if ((was?.order ?? null) !== now.order) out.order = now.order === null ? null : String(now.order);
  return out;
};

const folderOf = (path: string): string => path.slice(0, path.lastIndexOf("/"));
const line = (metric: OrgMetric): string => metricLine({ name: metric.name, target: metric.target, ...(metric.proposed ? { proposed: true } : {}) });
const lines = (area: OrgArea): string[] => area.metrics.map(line);
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((each, at) => each === b[at]);
/** A new area's folder name is its name, as somebody would type it in the files. */
const folderName = (name: string): string => name.trim();

export function publishPlan(base: OrgModel, next: OrgModel): PublishStep[] {
  const steps: PublishStep[] = [];
  const seats = new Map(base.seats.map((seat) => [seat.id, seat]));
  // New positions first: the ones that will report to them, or give them an area, name them.
  for (const seat of next.seats) {
    if (seat.path !== null) continue;
    const fields = { id: seat.id, kind: seat.holder?.kind ?? "bot", ...seatFields(undefined, seat) };
    steps.push({ kind: "seat.create", path: `organization/positions/${seat.id}/${ABOUT_NOTE}`, fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null)), says: `Add ${seat.title}` });
  }
  for (const seat of next.seats) {
    const was = seats.get(seat.id);
    if (seat.path === null || seat.etag === null || was === undefined) continue;
    const fields = seatFields(was, seat);
    if (Object.keys(fields).length > 0) steps.push({ kind: "seat.write", path: seat.path, etag: seat.etag, fields, says: `Change ${seat.title}` });
  }

  const areas = new Map(base.areas.map((area) => [area.id, area]));
  const kept = new Set(next.areas.map((area) => area.id));
  const at = (area: string) => `${area}/${ABOUT_NOTE}`;
  for (const area of next.areas) {
    const was = areas.get(area.id);
    if (was === undefined) continue;
    const changes: Change[] = [];
    // The whole workspace's area is the top position's unless its note says another.
    if (was.seat !== area.seat) changes.push(["position", area.seat]);
    if (was.order !== area.order) changes.push(["order", area.order === null ? null : String(area.order)]);
    // `metric:` and `target:` written by hand would win over the line that now says them (`metricsOf`).
    if (!same(lines(was), lines(area))) changes.push(["metrics", area.metrics.length === 0 ? null : lines(area)], ["metric", null], ["target", null]);
    if (changes.length > 0) steps.push({ kind: "props", of: "area", path: at(area.id), changes, was: was.said, says: `Change ${area.name || "the workspace"}` });
  }
  for (const area of base.areas) {
    if (kept.has(area.id)) continue;
    steps.push({ kind: "props", of: "area", path: at(area.id), changes: [[AREA_KEY, "false"], ["position", null]], was: area.said, says: `Take ${area.name} off the chart` });
  }

  // One write for a metric's note, however many areas track it.
  const read = new Map(base.areas.flatMap((area) => area.metrics).map((metric) => [metric.id, metric]));
  const told = new Set<string>();
  for (const metric of next.areas.flatMap((area) => area.metrics)) {
    const was = read.get(metric.id);
    if (metric.note === null || was === undefined || told.has(metric.note)) continue;
    const changes: Change[] = [];
    if (was.name !== metric.name) changes.push(["metric", metric.name]);
    if (was.short !== metric.short) changes.push(["short", metric.short.trim() || null]);
    if (was.formula !== metric.formula) changes.push(["formula", metric.formula]);
    if (was.every !== metric.every) changes.push(["every", metric.every]);
    if (changes.length === 0) continue;
    told.add(metric.note);
    steps.push({ kind: "props", of: "metric", path: metric.note, changes, was: metricSaid(was), says: `Change ${metric.name}` });
  }

  steps.push(...folderSteps(base, next, areas));
  for (const seat of base.seats) {
    if (seat.path === null || next.seats.some((each) => each.id === seat.id)) continue;
    steps.push({ kind: "trash", path: seat.path.endsWith(`/${ABOUT_NOTE}`) ? folderOf(seat.path) : seat.path, says: `Remove ${seat.title}` });
  }
  return steps;
}

/** A step this app itself refuses, said in words a person can be shown. */
export class Refused extends Error {}

/** Lines of front matter put into a note's text; throws, in words, one that can't be written. */
export function withLines(text: string, changes: readonly Change[]): string {
  return changes.reduce((at, [key, value]) => {
    const made = setNoteProperty(at, key, value) as { text: string } | { error: string };
    if ("error" in made) throw new Refused(`That can’t be saved: ${made.error}.`);
    return made.text;
  }, text);
}
export const EMPTY_NOTE = "---\n---\n";

/** Why this plan could not be carried out, or null: a folder it would need that is there already, or a line no note can hold. */
export function planProblem(base: OrgModel, steps: readonly PublishStep[]): string | null {
  const taken = new Set(base.folders);
  for (const step of steps) {
    if (step.kind === "props" || step.kind === "area.create") {
      try {
        withLines(EMPTY_NOTE, step.changes);
      } catch (issue) {
        return (issue as Error).message;
      }
    }
    const to = step.kind === "move" ? step.to : step.kind === "area.create" ? folderOf(step.path) : null;
    if (to === null || (step.kind === "move" && step.from.toLowerCase() === to.toLowerCase())) continue;
    if (taken.has(to.toLowerCase())) return `There is already a folder called ${to.slice(to.lastIndexOf("/") + 1)} there. Pick another name, or publish first if you have just renamed or deleted it.`;
    taken.add(to.toLowerCase());
  }
  return null;
}

/** New areas' notes, and the folders of renamed and moved ones, the deepest first so a move never carries another away unseen. */
function folderSteps(base: OrgModel, next: OrgModel, was: ReadonlyMap<string, OrgArea>): PublishStep[] {
  const out: PublishStep[] = [];
  const now = new Map(next.areas.map((area) => [area.id, area.id]));
  const carry = (from: string, to: string) => {
    for (const [id, path] of now) if (path === from || path.startsWith(`${from}/`)) now.set(id, to + path.slice(from.length));
  };
  const home = (area: OrgArea): string => (area.parent === null ? next.root : (now.get(area.parent) ?? next.root));
  const add = (area: OrgArea) => {
    const folder = `${home(area)}/${folderName(area.name)}`;
    now.set(area.id, folder);
    const changes: Change[] = [[AREA_KEY, "true"], ["position", area.seat], ...(area.order === null ? [] : [["order", String(area.order)] as const]), ...(area.metrics.length === 0 ? [] : [["metrics", lines(area)] as const])];
    out.push({ kind: "area.create", path: `${folder}/${ABOUT_NOTE}`, changes, says: `Add ${area.name}` });
  };
  // A new area before anything that goes into it. One inside another new one waits for it.
  const fresh = next.areas.filter((area) => !was.has(area.id));
  for (const area of fresh) if (area.parent === null || was.has(area.parent)) add(area);
  for (let left = fresh.filter((area) => now.get(area.id) === area.id); left.length > 0; ) {
    const ready = left.filter((area) => now.get(area.parent!) !== area.parent);
    if (ready.length === 0) break;
    ready.forEach(add);
    left = left.filter((area) => !ready.includes(area));
  }
  const depth = (id: string) => id.split("/").length;
  for (const area of [...next.areas].sort((a, b) => depth(b.id) - depth(a.id))) {
    const before = was.get(area.id);
    // Moved up because the area it was in left the chart: its folder stays where it is, and reads the same.
    const lifted = before !== undefined && before.parent !== null && !now.has(before.parent) && area.parent === nextKept(base, before.parent, now);
    if (before === undefined || (before.name === area.name && (before.parent === area.parent || lifted))) continue;
    const from = now.get(area.id)!;
    const folder = before.parent === area.parent || lifted ? folderOf(from) : home(area);
    const name = before.name === area.name ? from.slice(from.lastIndexOf("/") + 1) : folderName(area.name);
    const to = `${folder}/${name}`;
    if (to === from) continue;
    out.push({ kind: "move", from, to, says: before.name === area.name ? `Move ${area.name}` : `Rename ${before.name}` });
    carry(from, to);
  }
  return out;
}

/** The nearest area above `id` that is still on the chart. */
function nextKept(base: OrgModel, id: string, now: ReadonlyMap<string, string>): string | null {
  for (let at = base.areas.find((area) => area.id === id); at !== undefined; at = base.areas.find((area) => area.id === at!.parent)) if (now.has(at.id)) return at.id;
  return null;
}

/**
 * The changes somebody has made to the organization and not published yet. Each is applied to the model as read, so the
 * chart shows it at once, Undo drops the last one, and Publish writes the difference (`publishPlan.ts`). Pure.
 */
import { metricKey } from "../files/folderPage/areas/seat";
import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import { allInside, areaIn, metricIn, reports, seatIn, under, type OrgArea, type OrgHolder, type OrgMetric, type OrgModel, type OrgSeat } from "./model";

export type OrgEdit =
  | { readonly kind: "seat.set"; readonly id: string; readonly title?: string; readonly holder?: OrgHolder | null; readonly parent?: string }
  | { readonly kind: "seat.add"; readonly id: string; readonly title: string; readonly parent: string | null; readonly holder: OrgHolder | null }
  | { readonly kind: "seat.remove"; readonly id: string }
  /** The positions beside each other, in the order they should stand. */
  | { readonly kind: "seat.order"; readonly ids: readonly string[] }
  | { readonly kind: "area.set"; readonly id: string; readonly name?: string; readonly seat?: string; readonly parent?: string | null }
  | { readonly kind: "area.add"; readonly id: string; readonly name: string; readonly parent: string | null; readonly seat: string }
  /** Off the chart. `whole` takes what is inside with it; otherwise that moves up a level. Its notes are kept either way. */
  | { readonly kind: "area.remove"; readonly id: string; readonly whole: boolean }
  | { readonly kind: "area.order"; readonly ids: readonly string[] }
  | { readonly kind: "metric.set"; readonly id: string; readonly name?: string; readonly short?: string; readonly target?: string | null; readonly formula?: string; readonly every?: string }
  | { readonly kind: "metric.add"; readonly id: string; readonly area: string; readonly name: string }
  | { readonly kind: "metric.remove"; readonly id: string }
  /** Into another area, behind the ones already there. */
  | { readonly kind: "metric.move"; readonly id: string; readonly to: string }
  /** The one its area is known by. */
  | { readonly kind: "metric.main"; readonly id: string };

const mapSeat = (model: OrgModel, id: string, make: (seat: OrgSeat) => OrgSeat): OrgModel => ({ ...model, seats: model.seats.map((seat) => (seat.id === id ? make(seat) : seat)) });
const mapArea = (model: OrgModel, id: string, make: (area: OrgArea) => OrgArea): OrgModel => ({ ...model, areas: model.areas.map((area) => (area.id === id ? make(area) : area)) });
const ordered = <T extends { readonly id: string; readonly order: number | null }>(list: readonly T[], ids: readonly string[]): T[] =>
  list.map((item) => (ids.includes(item.id) ? { ...item, order: ids.indexOf(item.id) + 1 } : item));

/** Why an edit can't be made to this model, or null when it can. */
export function problemWith(model: OrgModel, edit: OrgEdit): string | null {
  switch (edit.kind) {
    case "seat.set":
      if (seatIn(model, edit.id) === null) return "That position isn't here any more.";
      if (!seatIn(model, edit.id)!.writable) return "You can't change this position's note.";
      if (edit.parent !== undefined && (edit.parent === edit.id || under(model, edit.id).some((seat) => seat.id === edit.parent))) return "A position can't report to someone on its own team.";
      return edit.title !== undefined && edit.title.trim() === "" ? "Give it a title." : null;
    case "seat.add":
      return edit.title.trim() === "" ? "Give it a title." : seatIn(model, edit.id) !== null ? "That position already exists." : null;
    case "seat.remove": {
      const seat = seatIn(model, edit.id);
      return seat === null ? "That position isn't here any more." : seat.parent === null ? "The top position can't be removed." : model.unread.includes(seat.id) ? "Some of its areas could not be read just now, so it can't be removed yet." : !seat.writable || reports(model, seat.id).some((each) => !each.writable) ? "You can't change this position, or one that reports to it." : null;
    }
    case "area.set":
      if (areaIn(model, edit.id) === null) return "That area isn't here any more.";
      if (edit.parent != null && (edit.parent === edit.id || allInside(model, edit.id).some((area) => area.id === edit.parent))) return "An area can't go inside itself.";
      return edit.name !== undefined && !nameFits(edit.name) ? BAD_NAME : null;
    case "area.add":
      return nameFits(edit.name) ? null : BAD_NAME;
    case "area.remove":
      return edit.id === model.root || areaIn(model, edit.id) === null ? "That area can't be deleted." : null;
    case "metric.set":
      if (metricIn(model, edit.id) === null) return GONE;
      if (edit.name === undefined) return null;
      return edit.name.trim() === "" ? "Give it a name." : tracks(metricIn(model, edit.id)!.area, edit.name, edit.id) ? TWICE : null;
    case "metric.add":
      return edit.name.trim() === "" ? "Give it a name." : areaIn(model, edit.area) === null ? "That area isn't here any more." : tracks(areaIn(model, edit.area)!, edit.name) ? TWICE : null;
    case "metric.move":
      if (metricIn(model, edit.id) === null || areaIn(model, edit.to) === null) return GONE;
      return tracks(areaIn(model, edit.to)!, metricIn(model, edit.id)!.metric.name, edit.id) ? TWICE : null;
    case "metric.remove":
    case "metric.main":
      return metricIn(model, edit.id) === null ? GONE : null;
    default:
      return null;
  }
}

const GONE = "That metric isn't here any more.";
/** An area's metrics are told apart by name, so it can't track two of one name. */
const TWICE = "That area already tracks a metric with this name.";
const tracks = (area: OrgArea, name: string, but?: string): boolean => area.metrics.some((metric) => metric.id !== but && metricKey(metric.name) === metricKey(name));

/** An area is a folder, so its name has to be one. */
const nameFits = (name: string): boolean => name.trim() !== "" && !/[/\\:*?"<>|#[\]]/.test(name) && !name.trim().startsWith(".");
const BAD_NAME = "Give it a name without / or other signs a folder can't have.";

export function applyEdit(model: OrgModel, edit: OrgEdit): OrgModel {
  if (problemWith(model, edit) !== null) return model;
  switch (edit.kind) {
    case "seat.set":
      return mapSeat(model, edit.id, (seat) => ({
        ...seat,
        ...(edit.title === undefined ? {} : { title: edit.title.trim() }),
        ...(edit.holder === undefined ? {} : { holder: edit.holder }),
        // Beside new people, an old place in the order means nothing.
        ...(edit.parent === undefined || edit.parent === seat.parent ? {} : { parent: edit.parent, order: null }),
      }));
    case "seat.add":
      return { ...model, seats: [...model.seats, { id: edit.id, title: edit.title.trim(), parent: edit.parent, holder: edit.holder, order: null, path: null, etag: null, writable: true }] };
    case "seat.remove": {
      const up = seatIn(model, edit.id)!.parent;
      return {
        ...model,
        seats: model.seats.filter((seat) => seat.id !== edit.id).map((seat) => (seat.parent === edit.id ? { ...seat, parent: up, order: null } : seat)),
        areas: model.areas.map((area) => (area.seat === edit.id ? { ...area, seat: up } : area)),
      };
    }
    case "seat.order":
      return { ...model, seats: ordered(model.seats, edit.ids) };
    case "area.set":
      return mapArea(model, edit.id, (area) => ({
        ...area,
        ...(edit.name === undefined ? {} : { name: edit.name.trim() }),
        ...(edit.seat === undefined ? {} : { seat: edit.seat }),
        ...(edit.parent === undefined ? {} : { parent: edit.parent === model.root ? null : edit.parent }),
      }));
    case "area.add":
      return { ...model, areas: [...model.areas, { id: edit.id, name: edit.name.trim(), parent: edit.parent === model.root ? null : edit.parent, seat: edit.seat, order: null, metrics: [], about: "", said: "" }] };
    case "area.remove": {
      const gone = areaIn(model, edit.id)!;
      if (edit.whole) {
        const all = new Set([edit.id, ...allInside(model, edit.id).map((area) => area.id)]);
        return { ...model, areas: model.areas.filter((area) => !all.has(area.id)) };
      }
      const to = gone.parent ?? (areaIn(model, model.root) === null ? null : model.root);
      return {
        ...model,
        areas: model.areas
          .filter((area) => area.id !== edit.id)
          .map((area) => (area.parent === edit.id ? { ...area, parent: gone.parent } : area))
          .map((area) => (area.id === to ? { ...area, metrics: [...area.metrics, ...gone.metrics.filter((metric) => !tracks(area, metric.name))] } : area)),
      };
    }
    case "area.order":
      return { ...model, areas: ordered(model.areas, edit.ids) };
    case "metric.set": {
      const { kind: _, id, ...to } = edit;
      const change = (metric: OrgMetric): OrgMetric => ({ ...metric, ...to, ...(to.name === undefined ? {} : { name: to.name.trim() }), ...(to.target === undefined ? {} : { proposed: false }) });
      const note = metricIn(model, id)!.metric.note;
      // One note is one metric: whatever its note says changes everywhere the metric is tracked, but each area sets its own target.
      return {
        ...model,
        areas: model.areas.map((area) => ({
          ...area,
          metrics: area.metrics.map((metric) => (metric.id === id ? change(metric) : note !== null && metric.note === note ? { ...change(metric), target: metric.target, proposed: metric.proposed } : metric)),
        })),
      };
    }
    case "metric.add":
      return mapArea(model, edit.area, (area) => ({ ...area, metrics: [...area.metrics, { id: edit.id, name: edit.name.trim(), short: "", target: null, proposed: false, note: null, formula: "", every: "" }] }));
    case "metric.remove":
      return { ...model, areas: model.areas.map((area) => ({ ...area, metrics: area.metrics.filter((metric) => metric.id !== edit.id) })) };
    case "metric.move": {
      const { area: from, metric } = metricIn(model, edit.id)!;
      if (from.id === edit.to) return model;
      return { ...model, areas: model.areas.map((area) => (area.id === from.id ? { ...area, metrics: area.metrics.filter((each) => each !== metric) } : area.id === edit.to ? { ...area, metrics: [...area.metrics, metric] } : area)) };
    }
    case "metric.main":
      return { ...model, areas: model.areas.map((area) => ({ ...area, metrics: [...area.metrics.filter((metric) => metric.id === edit.id), ...area.metrics.filter((metric) => metric.id !== edit.id)] })) };
  }
}

/** How many of `edits` no longer fit, because what they change went away or was renamed since. */
export function lostEdits(model: OrgModel, edits: readonly OrgEdit[]): number {
  let lost = 0;
  edits.reduce((at, edit) => ((lost += problemWith(at, edit) === null ? 0 : 1), applyEdit(at, edit)), model);
  return lost;
}
export const applyEdits = (model: OrgModel, edits: readonly OrgEdit[]): OrgModel => edits.reduce(applyEdit, model);

/** The order that puts `id` one place earlier (-1) or later (1) beside `among`, or null at the end of the row. */
export function shifted(among: readonly { readonly id: string }[], id: string, by: -1 | 1): string[] | null {
  const ids = among.map((each) => each.id);
  const at = ids.indexOf(id);
  const to = at + by;
  if (at === -1 || to < 0 || to >= ids.length) return null;
  [ids[at], ids[to]] = [ids[to]!, ids[at]!];
  return ids;
}

/**
 * A position's folder name from its title, one nothing here has: `support-lead`, `support-lead-2`. `models` are the
 * organization as read and as drafted: one removed in the draft still has its folder until that is published.
 */
export function newSeatId(models: readonly OrgModel[], title: string): string {
  const base = title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "position";
  const taken = new Set(models.flatMap((model) => model.seats).flatMap((seat) => [seat.id, withoutTextExtension(seat.path?.split("/")[2] ?? "")]));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}


/**
 * What can be done to a position, an area or a metric from its menu, in the menu's order. Only what is possible is
 * listed: nothing is greyed out, and the workspace's own area is never renamed, moved or deleted. Pure.
 */
import { problemWith, shifted } from "../edits";
import { areaIn, areasRunBy, inOrder, metricIn, reports, seatIn, type OrgModel } from "../model";
import type { OrgSubject } from "../orgUi";

export type Act =
  | "rename" | "add" | "area" | "holder" | "parent" | "before" | "after" | "remove"
  | "short" | "metric" | "runs" | "into"
  | "setup" | "main"
  | "newSeat" | "newArea";

export interface MenuAct {
  readonly id: Act;
  readonly label: string;
  readonly detail?: string;
}

/** The areas beside this one on its position's card, in order; the workspace's own always stands first. */
const beside = (model: OrgModel, seat: string | null) => (seat === null ? [] : areasRunBy(model, seat).filter((area) => area.id !== model.root));
/** The new order with a position or area one place earlier or later, or null at the end of its row. */
export function moved(model: OrgModel, subject: OrgSubject, by: -1 | 1): string[] | null {
  if (subject.kind === "seat") {
    const seat = seatIn(model, subject.id);
    const row = seat === null || seat.parent === null ? [] : reports(model, seat.parent);
    // Putting them in order writes a line in every one of their notes.
    return row.every((each) => each.writable) ? shifted(row, subject.id, by) : null;
  }
  return subject.kind === "area" ? shifted(beside(model, areaIn(model, subject.id)?.seat ?? null), subject.id, by) : null;
}

/** `areas`: whether a new area is offered, which it is not while Areas is off. */
export function menuActs(model: OrgModel, subject: OrgSubject, areas = true): MenuAct[] {
  if (subject.kind === "add") return [{ id: "newSeat", label: "Add a position" }, ...(areas ? [{ id: "newArea", label: "Add an area" } as const] : [])];
  const step = (by: -1 | 1, name: (id: string) => string): MenuAct[] => {
    const next = moved(model, subject, by);
    if (next === null) return [];
    // Moved one place, the one passed is now on its other side.
    const passed = next[next.indexOf(subject.id) - by]!;
    return [{ id: by === -1 ? "before" : "after", label: `Move ${by === -1 ? "before" : "after"} ${name(passed)}` }];
  };
  if (subject.kind === "seat") {
    const seat = seatIn(model, subject.id);
    if (seat === null) return [];
    const can = problemWith(model, { kind: "seat.set", id: seat.id }) === null;
    const title = (id: string) => seatIn(model, id)?.title ?? "";
    return [
      ...(can ? [{ id: "rename", label: "Rename" } as const] : []),
      { id: "add", label: "Add a position under it" },
      ...(areas ? [{ id: "area", label: "Give it a new area" } as const] : []),
      ...(can ? [{ id: "holder", label: "Change who holds it" } as const] : []),
      ...(can && seat.parent !== null ? [{ id: "parent", label: "Change who it reports to" } as const] : []),
      ...step(-1, title),
      ...step(1, title),
      ...(problemWith(model, { kind: "seat.remove", id: seat.id }) === null
        ? [{ id: "remove", label: "Remove this position", ...(seat.path === null ? {} : { detail: "Its note goes to the trash" }) } as const]
        : []),
    ];
  }
  if (subject.kind === "area") {
    const area = areaIn(model, subject.id);
    if (area === null) return [];
    const own = area.id !== model.root;
    const name = (id: string) => areaIn(model, id)?.name ?? "";
    return [
      ...(own ? [{ id: "rename", label: "Rename" } as const] : []),
      ...(area.metrics[0] !== undefined && area.metrics[0].note !== null ? [{ id: "short", label: "Set its short name" } as const] : []),
      { id: "metric", label: "Add a metric to it" },
      { id: "add", label: "Add an area inside" },
      { id: "runs", label: "Change who runs it" },
      ...(own ? [{ id: "into", label: "Move it into another area" } as const] : []),
      ...step(-1, name),
      ...step(1, name),
      ...(own ? [{ id: "remove", label: "Delete the area" } as const] : []),
    ];
  }
  const at = metricIn(model, subject.id);
  if (at === null) return [];
  return [
    { id: "setup", label: "Change how it works" },
    ...(at.metric.note === null ? [] : [{ id: "short", label: "Set its short name" } as const]),
    ...(model.areas.length < 2 ? [] : [{ id: "into", label: "Move it to another area" } as const]),
    ...(at.area.metrics[0]?.id === at.metric.id ? [] : [{ id: "main", label: `Make it the main number of ${at.area.id === model.root ? "the workspace" : at.area.name}` } as const]),
    { id: "remove", label: "Delete the metric" },
  ];
}

const joined = (parts: readonly (string | false)[]) => parts.filter((part): part is string => part !== false).join(" and ");
const counts = (n: number, one: string): string | false => n > 0 && `${n} ${one}${n === 1 ? "" : "s"}`;

/** "Removed Growth lead. Its team and 2 areas moved to Product & Growth." */
export function removedSaid(model: OrgModel, id: string): string {
  const left = leftBy(model, id);
  return `Removed ${seatIn(model, id)!.title}.${left === null ? "" : ` ${left[0]} moved to ${left[1]}.`}`;
}

/** What removing it will do: "Its note goes to the trash when you publish. Its team moves to Product & Growth." */
export function removingSays(model: OrgModel, id: string): string {
  const left = leftBy(model, id);
  return `${seatIn(model, id)!.path === null ? "It isn’t published yet." : "Its note goes to the trash when you publish."}${left === null ? "" : ` ${left[0]} will move to ${left[1]}.`}`;
}

/** What a position would leave behind, and who gets it: ["Its team and 2 areas", "Product & Growth"]. */
function leftBy(model: OrgModel, id: string): readonly [string, string] | null {
  const left = joined([reports(model, id).length > 0 && "its team", counts(areasRunBy(model, id).length, "area")]);
  return left === "" ? null : [`${left[0]!.toUpperCase()}${left.slice(1)}`, seatIn(model, seatIn(model, id)!.parent)?.title ?? "the top"];
}

/** "2 metrics and 1 area"; "" for an area with nothing in it. */
export const insideCounted = (metrics: number, areas: number): string => joined([counts(metrics, "metric"), counts(areas, "area")]);

/** Another area in the same place with this name: they would be one folder. */
export const nameTaken = (model: OrgModel, name: string, parent: string | null, but?: string): boolean =>
  inOrder(model.areas, (area) => area.name).some((area) => area.id !== but && area.id !== model.root && area.parent === (parent === model.root ? null : parent) && area.name.trim().toLowerCase() === name.trim().toLowerCase());

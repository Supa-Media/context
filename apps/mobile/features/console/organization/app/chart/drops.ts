/** What may be picked up on the chart and where it may be put down, and what is said once it has been. Pure. */
import { problemWith, type OrgEdit } from "../edits";
import { areaIn, areaName, metricIn, seatIn, type OrgModel } from "../model";
import type { Hauled } from "./ChartCards";

export type Held = Pick<Hauled, "kind" | "id">;

/** A card goes onto another card, an area onto the position that should run it, a supporting metric onto another area. */
export function dropOf(model: OrgModel, held: Held, onto: string, workspace: string): { edit: OrgEdit; said: string } | null {
  const made = change(model, held, onto, workspace);
  return made === null || problemWith(model, made.edit) !== null ? null : made;
}

function change(model: OrgModel, held: Held, onto: string, workspace: string): { edit: OrgEdit; said: string } | null {
  if (held.kind === "metric") {
    const [found, to] = [metricIn(model, held.id), areaIn(model, onto)];
    return found === null || to === null || found.area.id === to.id ? null : { edit: { kind: "metric.move", id: held.id, to: to.id }, said: `${found.metric.name} is now in ${areaName(model, to, workspace)}.` };
  }
  const to = seatIn(model, onto);
  if (to === null) return null;
  if (held.kind === "area") {
    const area = areaIn(model, held.id);
    return area === null || area.seat === to.id ? null : { edit: { kind: "area.set", id: area.id, seat: to.id }, said: `${areaName(model, area, workspace)} is now run by ${to.title}.` };
  }
  const seat = seatIn(model, held.id);
  return seat === null || seat.parent === to.id ? null : { edit: { kind: "seat.set", id: seat.id, parent: to.id }, said: `${seat.title} now reports to ${to.title}.` };
}

/** Whether there is anywhere at all to put it, so a card that can't move pans the paper instead. */
export const canLift = (model: OrgModel, held: Held, workspace: string): boolean =>
  (held.kind === "metric" ? model.areas : model.seats).some(({ id }) => dropOf(model, held, id, workspace) !== null);

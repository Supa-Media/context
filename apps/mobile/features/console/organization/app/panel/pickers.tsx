/**
 * The three things a menu here asks for: a position, whoever holds one, or an area. Each opens from the control pressed,
 * with the one it is now marked, and leaves out what can't be chosen.
 */
import { Menu } from "../../../../design/components/Menu";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import type { MenuItem } from "../../../files/menuItem";
import { HolderFace } from "../HolderFace";
import { areaIn, areasInside, chainOf, inOrder, type OrgArea, type OrgHolder, type OrgModel, type OrgSeat } from "../model";
import { useOrg } from "../orgUi";

export interface PickerProps<T> {
  readonly on: string | null;
  readonly anchor?: Anchor;
  readonly title: string;
  readonly without?: ReadonlySet<string>;
  readonly onPick: (picked: T) => void;
  readonly onClose: () => void;
}
const FACE = 20;
export const NOBODY = "nobody";
export const TOP_LEVEL = "The top level";

export function SeatPicker({ on, anchor, title, without, onPick, onClose }: PickerProps<string>) {
  const { model } = useOrg();
  const items: MenuItem<string>[] = seatsInLine(model)
    .filter((seat) => without?.has(seat.id) !== true)
    .map((seat) => ({ id: seat.id, label: seat.title, checked: seat.id === on, leading: <HolderFace holder={seat.holder} size={FACE} />, testID: `org-pick-${seat.id}` }));
  return <Menu items={items} title={title} {...(anchor === undefined ? {} : { anchor })} onSelect={(id) => (id === on ? undefined : onPick(id))} onDismiss={onClose} />;
}

/** Every position with the ones that report to it after it, the way the chart reads. */
function seatsInLine(model: OrgModel): OrgSeat[] {
  const place = new Map(inOrder(model.seats, (seat) => seat.title).map((seat, i) => [seat.id, String(i).padStart(4, "0")]));
  const line = new Map(model.seats.map((seat) => [seat.id, chainOf(model, seat.id).map((each) => place.get(each.id)).join("/")]));
  return [...model.seats].sort((a, b) => line.get(a.id)!.localeCompare(line.get(b.id)!));
}

export function HolderPicker({ on, anchor, title, onPick, onClose }: PickerProps<OrgHolder | null>) {
  const { holders } = useOrg();
  const items: MenuItem<string>[] = [
    ...holders.map((holder) => ({ id: `holder:${holder.id}`, label: holder.name, checked: holder.id === on, leading: <HolderFace holder={holder} size={FACE} />, testID: `org-pick-${holder.id}` })),
    { id: NOBODY, label: "Nobody yet", checked: on === null, leading: <HolderFace holder={null} size={FACE} />, testID: `org-pick-${NOBODY}` },
  ];
  const pick = (id: string) => {
    const holder = holders.find((each) => `holder:${each.id}` === id) ?? null;
    if ((holder?.id ?? null) !== on) onPick(holder);
  };
  return <Menu items={items} title={title} {...(anchor === undefined ? {} : { anchor })} onSelect={pick} onDismiss={onClose} />;
}

/** An area by its whole way down: "Finance, Filings". */
export function areaSaid(model: OrgModel, area: OrgArea): string {
  const names = [area.name];
  for (let up = areaIn(model, area.parent); up !== null && names.length < 20; up = areaIn(model, up.parent)) names.unshift(up.name);
  return names.join(", ");
}
export const insideSaid = (model: OrgModel, id: string | null): string => {
  const area = areaIn(model, id);
  return area === null || area.id === model.root ? TOP_LEVEL : areaSaid(model, area);
};

/** `on` and what is picked are area ids; the top level is the workspace's own (`model.root`). `whole` names it where a metric goes into it. */
export function AreaPicker({ on, anchor, title, without, whole, onPick, onClose }: PickerProps<string> & { whole?: string }) {
  const { model } = useOrg();
  const deep = (parent: string | null, seen: number): OrgArea[] => (seen > 20 ? [] : areasInside(model, parent).flatMap((area) => [area, ...deep(area.id, seen + 1)]));
  const items: MenuItem<string>[] = [
    // A metric needs an area to go in: the workspace's own takes one only where it has a line on the chart.
    ...(whole === undefined ? [TOP_LEVEL] : areaIn(model, model.root) === null ? [] : [whole]).map((label) => ({ id: model.root, label })),
    ...deep(null, 0).map((area) => ({ id: area.id, label: areaSaid(model, area) })),
  ]
    .filter((item) => without?.has(item.id) !== true)
    .map((item) => ({ ...item, checked: item.id === (on ?? model.root), testID: `org-pick-${item.id}` }));
  return <Menu items={items} title={title} {...(anchor === undefined ? {} : { anchor })} onSelect={(id) => (id === (on ?? model.root) ? undefined : onPick(id))} onDismiss={onClose} />;
}

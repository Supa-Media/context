/**
 * Everything that opens over the page: the menu of a position, an area or a metric, wherever it was asked for, and the
 * small questions its rows lead to. Each ends in one change, shown at once and kept back until Publish.
 */
import { useState, type ReactNode } from "react";
import { Icon, type IconName } from "../../../../design/components/Icon";
import { Menu } from "../../../../design/components/Menu";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { useColors } from "../../../../design/theme";
import { AccessoryGlyph } from "../../../files/AccessoryGlyph";
import type { MenuItem } from "../../../files/menuItem";
import { problemWith } from "../edits";
import { allInside, areaIn, areaName, metricIn, seatIn, under, type OrgArea, type OrgMetric } from "../model";
import { useOrg, type OrgSubject } from "../orgUi";
import { AddDialog } from "./AddDialog";
import { DeleteAreaDialog } from "./DeleteAreaDialog";
import { menuActs, moved, nameTaken, removedSaid, type Act } from "./menuActs";
import { NameDialog } from "./NameDialog";
import { metricNameProblem } from "./panelWords";
import { AreaPicker, HolderPicker, SeatPicker } from "./pickers";

/** What a menu's row opened next, and where the menu was. */
interface Next {
  readonly act: Act;
  readonly on: OrgSubject & { readonly id: string };
  readonly anchor?: Anchor;
}

const ICONS: Readonly<Record<Act, IconName | "org">> = {
  rename: "compose", add: "plus", area: "tag", holder: "person", parent: "org", before: "chevronLeft", after: "chevronRight", remove: "trash",
  short: "compose", metric: "table", runs: "person", into: "org",
  setup: "gear", main: "arrowUp",
  newSeat: "person", newArea: "tag",
};

export function OrgOverlays() {
  const ui = useOrg();
  const colors = useColors();
  const [next, setNext] = useState<Next | null>(null);
  const { model, menu } = ui;
  if (!ui.canEdit) return null;

  const act = (id: Act) => {
    if (menu === null) return;
    const { subject, anchor } = menu;
    if (subject.kind === "add") return ui.setAsking({ what: id === "newArea" ? "area" : "seat", parent: null });
    const order = id === "before" || id === "after" ? moved(model, subject, id === "before" ? -1 : 1) : null;
    if (order !== null) return void ui.edit({ kind: subject.kind === "seat" ? "seat.order" : "area.order", ids: order });
    if (id === "add") return ui.setAsking({ what: subject.kind === "seat" ? "seat" : "area", parent: subject.id });
    if (id === "area") return ui.setAsking({ what: "area", parent: null, seat: subject.id });
    if (id === "setup") return ui.openPanel({ kind: "setup", id: subject.id }, ui.open !== null && ui.open.id === subject.id && ui.open.kind !== "setup");
    if (id === "main") {
      const at = metricIn(model, subject.id);
      return void (at !== null && ui.edit({ kind: "metric.main", id: subject.id }, `${at.metric.name} is now the main number of ${areaName(model, at.area, ui.workspace.name)}.`));
    }
    if (id === "remove" && subject.kind === "seat") return void ui.edit({ kind: "seat.remove", id: subject.id }, removedSaid(model, subject.id));
    if (id === "remove" && subject.kind === "metric") return void ui.edit({ kind: "metric.remove", id: subject.id }, `Deleted ${metricIn(model, subject.id)?.metric.name ?? "it"}.`);
    const area = subject.kind === "area" ? areaIn(model, subject.id) : null;
    if (id === "remove" && area !== null && area.metrics.length + allInside(model, area.id).length === 0) return void ui.edit({ kind: "area.remove", id: area.id, whole: false }, `Deleted ${area.name}. Its notes stay in the files.`);
    setNext({ act: id, on: subject, ...(anchor === undefined ? {} : { anchor }) });
  };

  const items: MenuItem<Act>[] =
    menu === null
      ? []
      : menuActs(model, menu.subject, ui.areasOn !== false).map((each) => {
          const icon = ICONS[each.id];
          return { ...each, leading: icon === "org" ? <AccessoryGlyph name="org" size={16} color={colors.accent} /> : <Icon name={icon} size={16} />, testID: `org-menu-${each.id}` };
        });
  return (
    <>
      {menu === null || items.length === 0 ? null : (
        <Menu items={items} title={titleOf(ui, menu.subject)} {...(menu.anchor === undefined ? {} : { anchor: menu.anchor })} onSelect={act} onDismiss={ui.closeMenu} />
      )}
      {next === null ? null : <After key={`${next.act}:${next.on.id}`} next={next} onClose={() => setNext(null)} />}
      {ui.asking === null ? null : <AddDialog asked={ui.asking} />}
    </>
  );
}

const titleOf = (ui: Pick<ReturnType<typeof useOrg>, "model" | "workspace">, subject: OrgSubject): string => {
  if (subject.kind === "add") return "Add";
  if (subject.kind === "seat") return seatIn(ui.model, subject.id)?.title ?? "";
  if (subject.kind === "metric") return metricIn(ui.model, subject.id)?.metric.name ?? "";
  const area = areaIn(ui.model, subject.id);
  return area === null ? "" : areaName(ui.model, area, ui.workspace.name);
};

/** The question a row of the menu leads to: who, where, or what it is called. */
function After({ next, onClose }: { next: Next; onClose: () => void }): ReactNode {
  const ui = useOrg();
  const { model } = ui;
  const { act, on } = next;
  const at = { onClose, ...(next.anchor === undefined ? {} : { anchor: next.anchor }) };
  if (on.kind === "seat") {
    const seat = seatIn(model, on.id);
    if (seat === null) return null;
    if (act === "rename") return <NameDialog title="Rename the position" was={seat.title} does="Rename" problem={(title) => problemWith(model, { kind: "seat.set", id: seat.id, title })} onDone={(title) => ui.edit({ kind: "seat.set", id: seat.id, title })} onClose={onClose} />;
    if (act === "holder") return <HolderPicker {...at} title="Held by" on={seat.holder?.id ?? null} onPick={(holder) => ui.edit({ kind: "seat.set", id: seat.id, holder })} />;
    if (act === "parent") return <SeatPicker {...at} title="Reports to" on={seat.parent} without={new Set([seat.id, ...under(model, seat.id).map((each) => each.id)])} onPick={(parent) => ui.edit({ kind: "seat.set", id: seat.id, parent })} />;
    return null;
  }
  if (on.kind === "metric") {
    const found = metricIn(model, on.id);
    if (found === null) return null;
    if (act === "short") return <ShortName metric={found.metric} onClose={onClose} />;
    if (act === "into") {
      const went = (to: string) => `${found.metric.name} is now in ${areaName(model, areaIn(model, to)!, ui.workspace.name)}.`;
      return <AreaPicker {...at} title="Move to" whole={ui.workspace.name} on={found.area.id} onPick={(to) => ui.edit({ kind: "metric.move", id: on.id, to }, went(to))} />;
    }
    return null;
  }
  const area = areaIn(model, on.id);
  return area === null ? null : <AfterArea act={act} area={area} at={at} />;
}

function AfterArea({ act, area, at }: { act: Act; area: OrgArea; at: { onClose: () => void; anchor?: Anchor } }): ReactNode {
  const ui = useOrg();
  const { model } = ui;
  const { onClose } = at;
  const name = areaName(model, area, ui.workspace.name);
  if (act === "rename") {
    const problem = (to: string) => problemWith(model, { kind: "area.set", id: area.id, name: to }) ?? (nameTaken(model, to, area.parent, area.id) ? "There is already an area with this name there." : null);
    return <NameDialog title="Rename the area" was={area.name} does="Rename" problem={problem} onDone={(to) => ui.edit({ kind: "area.set", id: area.id, name: to })} onClose={onClose} />;
  }
  if (act === "short" && area.metrics[0] !== undefined) return <ShortName metric={area.metrics[0]} onClose={onClose} />;
  if (act === "metric") {
    const has = area.metrics.map((metric) => metric.name);
    const add = (metric: string) => {
      const id = ui.newId();
      if (ui.edit({ kind: "metric.add", id, area: area.id, name: metric })) ui.openPanel(area.metrics.length === 0 ? { kind: "area", id: area.id } : { kind: "metric", id });
    };
    const taken = (to: string) => (metricNameProblem(to, has) === null ? null : has.some((each) => each.toLowerCase() === to.toLowerCase()) ? `${name} already has this metric.` : metricNameProblem(to));
    return <NameDialog title={`Add a metric to ${name}`} was="" does="Add it" from={ui.metricNames.filter((each) => !has.includes(each))} problem={taken} onDone={add} onClose={onClose} />;
  }
  if (act === "runs") return <SeatPicker {...at} title="Run by" on={area.seat} onPick={(seat) => ui.edit({ kind: "area.set", id: area.id, seat }, `${name} is now run by ${seatIn(model, seat)?.title ?? ""}.`)} />;
  if (act === "into") {
    // One it can't go into: itself, what is inside it, and wherever an area of its name already is.
    const taken = [model.root, ...model.areas.map((each) => each.id)].filter((id) => nameTaken(model, area.name, id, area.id));
    const without = new Set([area.id, ...allInside(model, area.id).map((each) => each.id), ...taken]);
    const went = (to: string) => `${area.name} is now ${to === model.root ? "at the top" : `part of ${areaIn(model, to)?.name ?? ""}`}.`;
    return <AreaPicker {...at} title="Move into" on={area.parent} without={without} onPick={(to) => ui.edit({ kind: "area.set", id: area.id, parent: to }, went(to))} />;
  }
  return act === "remove" ? <DeleteAreaDialog area={area} onClose={onClose} /> : null;
}

function ShortName({ metric, onClose }: { metric: OrgMetric; onClose: () => void }) {
  const ui = useOrg();
  return <NameDialog title={`Short name for ${metric.name}`} was={metric.short} does="Save" maxLength={16} empty problem={() => null} onDone={(short) => ui.edit({ kind: "metric.set", id: metric.id, short })} onClose={onClose} />;
}

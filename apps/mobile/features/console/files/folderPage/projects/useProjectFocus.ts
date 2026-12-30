/**
 * Where the Projects page's Leads and Areas are: the places to choose from (`projectFocus.ts`), and the one being looked
 * at, remembered for this viewer so the page opens on the lead or area they last left it on (`viewMemory.ts`). A place
 * that has emptied, or whose lead has left the chart, gives way to the one around it.
 */

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { botIdentityFor, botsVersion, subscribeBots } from "../../../faces/botIdentity";
import { personWords } from "../../../orgPage/people";
import { usePeopleNames } from "../../../orgPage/peopleNames";
import type { OrgHolder } from "../../../orgApp/model";
import { positionName, type Position } from "../../../settings/organization/projectAuthority";
import type { FolderItem } from "../model";
import { rememberedFocus, rememberFocus } from "../viewMemory";
import { projectPause } from "./lifecycle";
import { chartIndex, type LeadChart } from "./projectLeads";
import { areaPlaces, leadPlaces, placesAt, sentenceTitle, type FocusPlace } from "./projectFocus";

export type FocusView = "leads" | "areas";

/** Projects counted apart: all of the place's, and those in none of the places inside it. */
export type PutAwayProjects = Pick<FocusPlace, "items" | "own">;

export interface ProjectFocus {
  readonly view: FocusView;
  /** Every lead or area, for the page of all of them. */
  readonly places: readonly FocusPlace[];
  /** The place looked at and the ones around it, outermost first; none on the page of all of them. */
  readonly trail: readonly FocusPlace[];
  /** The parked and the finished projects of what is looked at: counted apart, at the page's foot. */
  readonly parked: PutAwayProjects;
  readonly finished: PutAwayProjects;
  open(at: readonly string[]): void;
  /** Whose position a name in a front note is. */
  seatOf(name: string): Position | null;
  titleOf(position: Position): string;
  holderOf(position: Position): OrgHolder | null;
}

const NO_CHART: LeadChart = { positions: [], root: "" };

export function useProjectFocus({
  view,
  items,
  held,
  chart,
  areaTitled,
  isDone,
  workspaceId,
  folder,
  onMove,
}: {
  view: FocusView;
  items: readonly FolderItem[];
  /** Projects parked at their lifecycle's open step (`useDerivedProjectItemsState`). */
  held: ReadonlySet<string>;
  /** Null until it is here, or where there is none: nothing is placed. */
  chart: LeadChart | null;
  /** What an area is called (`AreaChoices.titled`); absent until the areas are read, and every folder then counts as one. */
  areaTitled: ((path: string) => string | null) | undefined;
  isDone: (status: string) => boolean;
  workspaceId: string | null;
  folder: string;
  /** Going to another place: a project open from the last one closes. */
  onMove: () => void;
}): ProjectFocus {
  const people = usePeopleNames();
  const bots = useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  const [picked, setPicked] = useState<{ workspaceId: string | null; folder: string; at: readonly string[] } | null>(null);
  const at = useMemo(() => {
    if (picked?.workspaceId === workspaceId && picked.folder === folder) return picked.at;
    return workspaceId === null ? [] : rememberedFocus(workspaceId, folder);
  }, [picked, workspaceId, folder]);
  const open = useCallback(
    (next: readonly string[]) => {
      onMove();
      setPicked({ workspaceId, folder, at: next });
      if (workspaceId !== null) rememberFocus(workspaceId, folder, next);
    },
    [folder, workspaceId, onMove],
  );

  const names = useMemo(() => {
    const titleOf = (position: Position) => sentenceTitle(positionName(position), (word) => botIdentityFor(word) !== undefined);
    const holderOf = (position: Position): OrgHolder | null => {
      const actor = position.actor?.trim();
      if (!actor) return null;
      return { id: actor, kind: position.kind === "human" ? "human" : "bot", name: position.kind === "human" ? personWords(actor, people) : (botIdentityFor(actor)?.name ?? actor) };
    };
    const index = chartIndex(chart ?? NO_CHART, (position) => {
      const holder = holderOf(position);
      return holder === null ? [] : [holder.id, holder.name];
    });
    return { titleOf, holderOf, index };
    // `bots` is the bots' names, read by `botIdentityFor`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chart, people, bots]);

  const sorted = useMemo(() => {
    const finished = items.filter((item) => isDone(item.status) || /^cancell?ed$/i.test(item.status.trim()));
    const over = new Set(finished);
    const parked = items.filter((item) => !over.has(item) && (held.has(item.path) || projectPause(item.status) !== null));
    const away = new Set([...finished, ...parked]);
    return { active: items.filter((item) => !away.has(item)), parked, finished };
  }, [items, held, isDone]);

  const placed = useMemo(() => {
    const place = (some: readonly FolderItem[]): readonly FocusPlace[] =>
      chart === null
        ? []
        : view === "leads"
          ? leadPlaces(some, chart.root, names.index, names.titleOf)
          : areaPlaces(some, chart.root, areaTitled ?? ((path) => path.slice(path.lastIndexOf("/") + 1)));
    return { active: place(sorted.active), parked: place(sorted.parked), finished: place(sorted.finished) };
  }, [chart, view, names, sorted, areaTitled]);

  return useMemo(() => {
    const trail = placesAt(placed.active, at);
    const here = trail.map((place) => place.id);
    /** The same place's projects among the parked or the finished ones. */
    const same = (places: readonly FocusPlace[], all: readonly FolderItem[]): PutAwayProjects => {
      if (here.length === 0) return { items: all, own: all };
      const found = placesAt(places, here);
      return found.length === here.length ? found.at(-1)! : { items: [], own: [] };
    };
    return {
      view,
      places: placed.active,
      trail,
      parked: same(placed.parked, sorted.parked),
      finished: same(placed.finished, sorted.finished),
      open,
      seatOf: (name) => names.index.heldBy(name),
      titleOf: names.titleOf,
      holderOf: names.holderOf,
    };
  }, [view, placed, sorted, at, open, names]);
}

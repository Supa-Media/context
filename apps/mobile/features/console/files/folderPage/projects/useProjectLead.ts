/**
 * The Lead menu's rows and the projects its choice leaves (`projectLeads.ts`), for `RankedList`. A row says how many
 * open projects that lead has. A choice whose lead has left the chart is Everyone again.
 */

import { useMemo, useSyncExternalStore } from "react";
import type { MenuItem } from "../../menuItem";
import { botIdentityFor, botsVersion, subscribeBots } from "../../../faces/botIdentity";
import { handleWords } from "../../../orgPage/orgPanelFacts";
import { holderOf } from "../../../orgPage/orgTree";
import { usePeopleNames } from "../../../orgPage/peopleNames";
import { positionName, type Position } from "../../../settings/organization/projectAuthority";
import { ownerLabel, type OwnerChoice } from "../items";
import type { FolderItem } from "../model";
import { projectLeads, type LeadChart } from "./projectLeads";

/** The row that shows every project. */
export const EVERYONE = "everyone";

const countWords = (count: number) => (count === 1 ? "1 project" : `${count} projects`);

export function useProjectLead({
  items,
  chart,
  picked,
  isDone,
  owners,
}: {
  items: readonly FolderItem[];
  chart: LeadChart | null;
  picked: string | undefined;
  isDone: (status: string) => boolean;
  owners: OwnerChoice | undefined;
}): { items: readonly FolderItem[]; lead: string | null; leadItems: MenuItem<string>[] } {
  const people = usePeopleNames();
  const bots = useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  const leads = useMemo(() => (chart === null ? [] : projectLeads(items, chart)), [items, chart]);
  const open = useMemo(() => new Set(items.filter((item) => !isDone(item.status)).map((item) => item.path)), [items, isDone]);
  const chosen = picked === undefined ? undefined : leads.find((lead) => lead.key === picked);
  const shown = useMemo(() => (chosen === undefined ? items : items.filter((item) => chosen.projects.has(item.path))), [items, chosen]);
  return useMemo(() => {
    /** Who holds it, as the rest of the page names them; a vacant position by its title. */
    const nameOf = (position: Position): string => {
      const holder = holderOf(position, people);
      if (holder === null) return positionName(position);
      return position.kind === "human" ? ownerLabel(owners, holder) : (botIdentityFor(holder)?.name ?? handleWords(holder));
    };
    const rows = leads
      .map((lead) => ({ lead, count: [...lead.projects].filter((path) => open.has(path)).length }))
      .filter(({ lead, count }) => count > 0 || lead === chosen);
    return {
      items: shown,
      lead: chosen === undefined ? null : nameOf(chosen.position),
      leadItems:
        rows.length === 0
          ? []
          : [
              { id: EVERYONE, label: "Everyone", value: `All ${countWords(open.size)}`, checked: chosen === undefined },
              ...rows.map(({ lead, count }) => ({ id: lead.key, label: nameOf(lead.position), value: countWords(count), checked: lead === chosen })),
            ],
    };
    // `bots` is the bots' names, read by `botIdentityFor`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, open, chosen, shown, people, owners, bots]);
}

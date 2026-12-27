import { useEffect, useMemo, useReducer } from "react";
import { areaName, areasRunBy, inOrder, seatsHeldBy } from "../model";
import { useOrg } from "../orgUi";
import { areaRows, cardTall, projectRows, type CardRow } from "./cardRows";
import { cardKey, forestOf, type ChartCard } from "./forest";
import { planChart, type Plan } from "./plan";
import { textWidth, whenFontArrives } from "./textWidth";

/** The chart as it should stand now, and the lines on each of its cards. `box` is the room it has with no panel open. */
export function usePlan(box: { width: number; height: number } | null): { plan: Plan; rowsOf: (key: string) => readonly CardRow[] } | null {
  const ui = useOrg();
  const [font, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => whenFontArrives(again), []);
  const { model, team, everyone, folded, rest, show, pills: look, reading, workspace, projects } = ui;
  const [width, height] = [box?.width ?? 0, box?.height ?? 0];
  return useMemo(() => {
    if (width === 0 || height === 0) return null;
    const input = { show, look, nameOf: (area: (typeof model.areas)[number]) => areaName(model, area, workspace.name), reading, textWidth };
    const loose = everyone && show.areas ? inOrder(model.areas.filter((area) => area.seat === null), (area) => area.name) : [];
    const rows = (card: ChartCard, wide: number): CardRow[] => {
      if (card.kind === "rest") return [];
      if (card.kind === "loose") return areaRows(loose, wide, input);
      const { holder } = card.seat;
      return [...(show.waiting && holder !== null ? [{ kind: "wait", holder } as const] : []), ...(holder === null ? [] : projectRows(holder, seatsHeldBy(model, holder.id)[0]?.id === card.id, show, projects)), ...(show.areas ? areaRows(areasRunBy(model, card.id), wide, input) : [])];
    };
    const forest = forestOf({ model, team: team?.id ?? null, everyone, folded, rest, foldRest: show.areas && !show.unheld && !show.projects });
    const plan = planChart({ forest, loose: loose.length > 0, tallOf: (card, wide) => cardTall(rows(card, wide)), look, box: { width, height } });
    const made = new Map(plan.nodes.map((node) => [cardKey(node.card), rows(node.card, plan.wide)]));
    return { plan, rowsOf: (key: string) => made.get(key) ?? [] };
    // `font`: the same words are another width in another font.
  }, [width, height, model, team, everyone, folded, rest, show, look, reading, workspace.name, projects, font]);
}

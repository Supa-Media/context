/**
 * What the cards on the chart and the list on the left are drawn from, so that a press draws one card again and not all
 * of them (Seyi, 2026-12-25: "this page is super slow now, slow to move around and click through"). The app's context
 * changes with everything anyone does; this one changes only with what they show, and each card is told by itself what
 * is open or being renamed on it.
 */
import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";
import { areaIn, metricIn } from "../model";
import { useOrg, type OrgUi } from "../orgUi";
import type { ChartCard } from "./forest";

/** Everything they read that is not a way to change something. */
const DRAWN = ["model", "base", "reading", "show", "pills", "load", "projects", "usual", "now", "top", "team", "everyone", "inTeam", "holders", "view", "canEdit", "areasOn", "compact"] as const satisfies readonly (keyof OrgUi)[];
type Drawn = (typeof DRAWN)[number];
type Acts = { [K in keyof OrgUi as OrgUi[K] extends (...args: never[]) => unknown ? (K extends Drawn ? never : K) : never]: OrgUi[K] };
/** What they may read: anything else is a type error, so nothing drawn from it can go stale unnoticed. */
export type StillOrg = Pick<OrgUi, Drawn | "workspace"> & Acts;
export type CardOrg = StillOrg & Pick<OrgUi, "open" | "naming">;

/** A context of its own: React draws every reader of the app's again when that changes, even one given another value. */
const StillContext = createContext<CardOrg | null>(null);
export function useCardOrg(): CardOrg {
  const own = useContext(StillContext);
  if (own === null) throw new Error("useCardOrg is only for what stands inside Still or StillCard.");
  return own;
}
/** `useCardOrg` where no one card is meant: what is open is `useOpenNow`. */
export const useStillOrg: () => StillOrg = useCardOrg;
/** What is open, for the few parts inside `Still` that mark it. */
const OpenNow = createContext<OrgUi["open"]>(null);
export const useOpenNow = () => useContext(OpenNow);

/** The same object until something drawn from it has changed. Its ways to change things always act on the latest. */
export function useStill(ui: OrgUi): StillOrg {
  const now = useRef(ui);
  now.current = ui;
  return useMemo(
    () => {
      const still: Record<string, unknown> = { workspace: ui.workspace };
      for (const key of DRAWN) still[key] = ui[key];
      for (const [key, value] of Object.entries(ui))
        if (typeof value === "function" && !(key in still)) still[key] = (...args: unknown[]) => (now.current[key as keyof OrgUi] as (...args: unknown[]) => unknown)(...args);
      return still as unknown as StillOrg;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [...DRAWN.map((key) => ui[key]), ui.workspace.id, ui.workspace.name],
  );
}

/** What is open, where it is drawn on this card; null for every other card, which then has nothing new to draw. */
export function openOn(ui: OrgUi, card: ChartCard): OrgUi["open"] {
  const { open, model } = ui;
  if (open === null || card.kind === "rest") return null;
  if (open.kind === "seat") return card.kind === "seat" && card.id === open.id ? open : null;
  const area = open.kind === "area" ? areaIn(model, open.id) : metricIn(model, open.id)?.area;
  return (area?.seat ?? null) === (card.kind === "seat" ? card.id : null) ? open : null;
}

/** Everything inside is drawn again only when `useStill` changes, as long as `children` is the same element each time. */
export function Still({ children }: { children: ReactNode }) {
  const ui = useOrg();
  const still = useStill(ui);
  return (
    <OpenNow.Provider value={ui.open}>
      <StillCard still={still} open={null} naming={null}>{children}</StillCard>
    </OpenNow.Provider>
  );
}

export function StillCard({ still, open, naming, children }: { still: StillOrg; open: OrgUi["open"]; naming: string | null; children: ReactNode }) {
  const own = useMemo((): CardOrg => ({ ...still, open, naming }), [still, open, naming]);
  return <StillContext.Provider value={own}>{children}</StillContext.Provider>;
}

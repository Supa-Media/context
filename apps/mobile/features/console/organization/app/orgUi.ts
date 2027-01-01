/**
 * What every part of the Organization app shares: the model with the changes made so far, what is shown and open, and
 * the ways to change either. `useOrgUi` makes it from the app's reads (`OrgApp.tsx`); the chart, the office, the panel
 * and the list on the left take it from the context and keep nothing of their own that another part needs.
 */
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { Anchor } from "../../../design/components/popoverPlacement";
import type { ToastSpec } from "../../../design/components/Toast";
import { setOrgDraft, useOrgDraft } from "./draft";
import { applyEdit, applyEdits, problemWith, type OrgEdit } from "./edits";
import { areaIn, chainOf, loads, metricIn, seatIn, topSeat, under, usualLoad, type OrgArea, type OrgHolder, type OrgLoad, type OrgMetric, type OrgModel, type OrgSeat } from "./model";
import type { OrgLiveSpending } from "../office/officeModel";
import type { OrgReplay } from "../office/officeReplay";
import type { OrgAddress } from "./orgAddress";
import type { FolderListSource } from "../../files/listBlock/model";
import type { OrgProjects } from "./orgProjects";
import { planProblem, publishPlan } from "./publishPlan";
import { sameProjectLines } from "./chart/cardRows";
import { counted, type Reading } from "./readingWords";

/** What the left list's checkboxes turn on (Seyi, 2026-12-25: "show less or more detail"). */
export interface OrgShow {
  readonly holders: boolean;
  readonly waiting: boolean;
  /** How many projects each holder has. */
  readonly projects: boolean;
  /** Their names too, most urgent first. */
  readonly titles: boolean;
  readonly areas: boolean;
  /** Each area's main number on its pill. */
  readonly numbers: boolean;
  /** The supporting metrics too, as plain lines. */
  readonly every: boolean;
  /** Positions that run no area, instead of folding them together. */
  readonly unheld: boolean;
}
export const SHOW_FIRST: OrgShow = { holders: false, waiting: false, projects: false, titles: false, areas: true, numbers: true, every: false, unheld: false };

/** What a menu or a small question is about. */
export type OrgSubject = { readonly kind: "seat" | "area" | "metric"; readonly id: string } | { readonly kind: "add" };
/** What the side panel shows. `setup` is a metric's own form, over its area. */
export type OrgOpen = { readonly kind: "seat" | "area" | "metric" | "setup"; readonly id: string };

export interface OrgUiInput {
  readonly model: OrgModel;
  readonly live: Parameters<typeof loads>[0];
  readonly holders: readonly OrgHolder[];
  /** Whose open projects are whose (`orgProjects.ts`). */
  readonly projects: OrgProjects;
  /** The signed-in workspace's query source, read only when the controller is opened. */
  readonly projectSource?: FolderListSource;
  /** Asks for them again after a read that failed. */
  readonly readProjects?: () => void;
  readonly reading: (metric: OrgMetric) => Reading;
  readonly metricNames: readonly string[];
  readonly workspace: { readonly id: string; readonly name: string };
  /** The reader's own holder id, when they hold a position. */
  readonly me: string | null;
  readonly address: OrgAddress;
  readonly go: (to: OrgAddress, how: "push" | "replace") => void;
  readonly canEdit: boolean;
  /** Whether areas are offered; absent is yes. */
  readonly areasOn?: boolean;
  readonly compact: boolean;
  readonly now: number;
  /** Sends a message to a position as the reader; absent where mail can't be sent. Answers what went wrong, or null. */
  readonly mail?: (seat: string, text: string) => Promise<string | null>;
  /** A past stretch of the office, to play again; absent where there is nothing to ask. */
  readonly replay?: (from: number, to: number) => Promise<OrgReplay | null>;
  /** Opens Agent Mail. */
  readonly openMail?: () => void;
  /** Opens an area's own page in the notes. */
  readonly openNote?: (path: string) => void;
  /** All the bots' spend today, from the live office read. */
  readonly spending?: OrgLiveSpending | { readonly unread: true } | null;
  /** Whether this reader may change the daily cap: owners only. */
  readonly canChangeSpending?: boolean;
  /** Saves the cap in `bots/about.md`; answers what went wrong, or null. */
  readonly saveSpending?: (dollars: number | null) => Promise<string | null>;
}

export function useOrgUi(input: OrgUiInput) {
  const { model: base, address, go } = input;
  const workspaceId = input.workspace.id;
  const { edits, settling } = useOrgDraft(workspaceId);
  const setEdits = useCallback((make: (was: readonly OrgEdit[]) => readonly OrgEdit[]) => setOrgDraft(workspaceId, (was) => ({ edits: make(was.edits) })), [workspaceId]);
  const [picked, setShow] = useState<OrgShow>(SHOW_FIRST);
  // With Areas off no card has an area, so nobody is folded away for having none.
  const show = useMemo(() => (input.areasOn === false ? { ...picked, areas: false } : picked), [input.areasOn, picked]);
  // A project somebody finished or added elsewhere never moves the cards while their names are being read: what is drawn
  // is kept until the reader changes what is shown, or the news is as tall.
  const drawn = useRef(input.projects);
  const projects = show.projects && show.titles && drawn.current.kind === "ready" && !sameProjectLines(drawn.current, input.projects) ? drawn.current : input.projects;
  drawn.current = projects;
  const [pills, setPills] = useState<"rings" | "color">("rings");
  /** Positions whose team is folded away, and those whose area-less positions are unfolded. */
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [rest, setRest] = useState<ReadonlySet<string>>(new Set());
  const [detail, setDetail] = useState<OrgOpen | null>(null);
  const [trail, setTrail] = useState<readonly OrgOpen[]>([]);
  const [menu, setMenu] = useState<{ subject: OrgSubject; anchor?: Anchor } | null>(null);
  const [asking, setAsking] = useState<{ what: "seat" | "area"; parent: string | null; seat?: string } | null>(null);
  const [toasts, setToasts] = useState<readonly ToastSpec[]>([]);
  /** On a phone, the list is a page of its own over the chart or the office. */
  const [listing, setListing] = useState(false);
  /** The position the chart should bring into sight, and a count so asking twice does it twice. */
  const [sight, setSight] = useState<{ id: string; n: number } | null>(null);
  const made = useRef(0);
  /** The position whose name is being written on its card. */
  const [naming, setNaming] = useState<string | null>(null);

  const model = useMemo(() => settling ?? applyEdits(base, edits), [base, edits, settling]);
  const load = useMemo(() => loads(input.live), [input.live]);
  const usual = useMemo(() => usualLoad(load), [load]);
  const top = topSeat(model);
  const team = seatIn(model, address.team) ?? top;
  const everyone = team === null || team.id === top?.id;
  // Everyone is everyone: a second position with nobody above it counts too.
  const inTeam = useMemo(() => new Set(everyone ? model.seats.map((seat) => seat.id) : [team!.id, ...under(model, team!.id).map((seat) => seat.id)]), [model, team, everyone]);

  const say = useCallback((message: string, more: Partial<ToastSpec> = {}) => {
    made.current += 1;
    setToasts([{ id: `org-${made.current}`, message, ...more }]);
  }, []);
  const undo = useCallback(() => {
    setToasts([]);
    // What is being published, or is half published, can only be finished or dropped.
    setOrgDraft(workspaceId, (was) => (was.busy || was.stuck !== null || was.settling !== null ? {} : { edits: was.edits.slice(0, -1) }));
  }, [workspaceId]);
  /** Makes one change, shown at once and kept back until Publish. False, with the reason said, where it can't be made. */
  const edit = useCallback(
    (change: OrgEdit, said?: string): boolean => {
      if (!input.canEdit) return false;
      const why = problemWith(model, change);
      if (why !== null) return say(why, { tone: "warn" }), false;
      const next = applyEdit(model, change);
      if (next === model) return false;
      // What it would take to publish, tried now, so nothing is kept back that could never go through.
      const cannot = planProblem(base, publishPlan(base, next));
      if (cannot !== null) return say(cannot, { tone: "warn" }), false;
      setEdits((was) => [...was, change]);
      if (said !== undefined) say(said, { undo });
      return true;
    },
    [base, model, input.canEdit, say, undo, setEdits],
  );
  /** An id for an area or metric that is not published yet. */
  const newId = useCallback(() => `new:${Date.now().toString(36)}-${(made.current += 1)}`, []);

  /* What is open: a position or area is in the address, a metric or its setup only in here, over its area. */
  const shown: OrgOpen | null =
    detail !== null ? detail : address.seat !== null ? { kind: "seat", id: address.seat } : address.area !== null ? { kind: "area", id: address.area } : null;
  const there = (open: OrgOpen) => (open.kind === "seat" ? seatIn(model, open.id) : open.kind === "area" ? areaIn(model, open.id) : metricIn(model, open.id)) !== null;
  const open = shown !== null && there(shown) ? shown : null;
  const put = (next: OrgOpen | null, widen = false) => {
    // A thing with no permanent id yet can't be in an address.
    const lasting = next !== null && !next.id.startsWith("new:") && (next.kind === "area" ? areaIn(base, next.id) !== null : next.kind === "seat" && seatIn(base, next.id) !== null);
    setDetail(lasting ? null : next);
    const to = { ...address, team: widen ? null : address.team, seat: lasting && next!.kind === "seat" ? next!.id : null, area: lasting && next!.kind === "area" ? next!.id : null };
    if (to.team !== address.team || to.seat !== address.seat || to.area !== address.area) go(to, shown === null ? "push" : "replace");
  };
  /** Opens the panel. `inside`: pressed in the panel itself, so its Back returns to what was open. */
  const openPanel = (next: OrgOpen, inside = false) => {
    setTrail(inside && open !== null ? [...trail, open] : []);
    const home = homeOf({ model }, next);
    // Found by a search outside the team that is drawn: draw everyone, so it is on the chart too.
    put(next, home !== null && !inTeam.has(home));
    if (home !== null) reveal(home);
  };
  const back = () => {
    const kept = trail.filter(there);
    const to = kept[kept.length - 1];
    setTrail(kept.slice(0, -1));
    put(to ?? null);
  };
  const close = () => {
    setTrail([]);
    put(null);
  };
  /** Brings a position into sight on the chart, unfolding whatever hides it. */
  const reveal = (id: string) => {
    const above = chainOf(model, id).slice(0, -1).map((seat) => seat.id);
    setFolded((was) => (above.some((each) => was.has(each)) ? new Set([...was].filter((each) => !above.includes(each))) : was));
    setSight((was) => ({ id, n: (was?.n ?? 0) + 1 }));
  };
  const flip = (set: typeof setFolded) => (id: string) => set((was) => new Set(was.has(id) ? [...was].filter((each) => each !== id) : [...was, id]));

  return {
    ...input,
    projects,
    base,
    model,
    load,
    usual,
    top,
    /** The position whose team is picked: the top one for Everyone. */
    team,
    everyone,
    inTeam,
    view: address.view,
    setView: (view: OrgAddress["view"]) => {
      setTrail([]);
      setDetail(null);
      setListing(false);
      go({ ...address, view, seat: null, area: null }, "push");
    },
    setTeam: (id: string | null) => {
      setTrail([]);
      setDetail(null);
      setListing(false);
      if (id !== null) setFolded((was) => new Set([...was].filter((each) => each !== id)));
      go({ ...address, team: id === top?.id ? null : id, seat: null, area: null }, "push");
    },
    show,
    toggleShow: (key: keyof OrgShow) => setShow((was) => ({ ...was, [key]: !was[key] })),
    pills,
    setPills,
    folded,
    toggleFold: flip(setFolded),
    rest,
    toggleRest: flip(setRest),
    open,
    trail,
    openPanel,
    back,
    close,
    sight,
    reveal,
    listing,
    setListing,
    edits,
    setEdits,
    edit,
    undo,
    newId,
    menu,
    askMenu: (subject: OrgSubject, anchor?: Anchor) => setMenu({ subject, ...(anchor === undefined ? {} : { anchor }) }),
    closeMenu: () => setMenu(null),
    /** The Add a position / Add an area dialog. */
    asking,
    setAsking,
    naming,
    setNaming,
    toasts,
    say,
    clearToasts: () => setToasts([]),
    dropToast: (id: string) => setToasts((was) => was.filter((toast) => toast.id !== id)),
  };
}

export type OrgUi = ReturnType<typeof useOrgUi>;

export const OrgUiContext = createContext<OrgUi | null>(null);
export function useOrg(): OrgUi {
  const ui = useContext(OrgUiContext);
  if (ui === null) throw new Error("useOrg is only for the Organization app's own parts.");
  return ui;
}

/* ----------------------------- words shared ----------------------------- */

/** The position something open is on; a metric or area nobody runs has none. */
export const homeOf = ({ model }: Pick<OrgUi, "model">, open: OrgOpen): string | null =>
  open.kind === "seat" ? open.id : open.kind === "area" ? (areaIn(model, open.id)?.seat ?? null) : (metricIn(model, open.id)?.area.seat ?? null);
export const holderWords = (holder: OrgHolder | null): string => holder?.name ?? "Nobody yet";
/** "Everyone", or whose team it is: "Product lead's team". */
export const teamWords = (ui: Pick<OrgUi, "everyone" | "team">): string => (ui.everyone || ui.team === null ? "Everyone" : `${ui.team.title}’s team`);
/** "27 positions, 11 of 39 metrics on target", for the picked team. */
export function teamLine(ui: Pick<OrgUi, "inTeam" | "model" | "reading">, good: (reading: Reading) => boolean): string {
  const metrics = ui.model.areas.filter((area) => area.seat !== null && ui.inTeam.has(area.seat)).flatMap((area) => area.metrics);
  const seats = counted(ui.inTeam.size, "position");
  return metrics.length === 0 ? seats : `${seats}, ${metrics.filter((metric) => good(ui.reading(metric))).length} of ${counted(metrics.length, "metric")} on target`;
}
export type { OrgArea, OrgHolder, OrgLoad, OrgMetric, OrgModel, OrgSeat };

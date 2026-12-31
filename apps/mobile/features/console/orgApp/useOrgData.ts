/**
 * Everything the Organization app reads, as one model: the positions (the project authority door's `chart`, with each
 * note's version), the areas and their metrics (`useOrgAreas`, the Areas page's own reads), and what waits on whom (the
 * live office's read). The positions and areas are waited for together, so nothing jumps once it is drawn; what waits
 * and the numbers land when they land.
 */
import type { Id } from "@context/convex/_generated/dataModel";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { onReturnToApp } from "../../app/returnToApp";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { errorWords } from "../files/browser/errorWords";
import type { Listings } from "../files/data/useDataWorkspace";
import { AREAS } from "../files/folderPage/areasHere";
import type { FolderPageHost } from "../files/folderPage/useFolderPage";
import { areasFolderNow } from "../files/jobIcons/jobFoldersNow";
import type { ListNote } from "../files/listBlock/model";
import type { OrgLiveSnapshot } from "../office/officeModel";
import { useOrgLiveIO, type OrgLiveIO } from "../office/useOrgLiveIO";
import { usePeopleNames } from "../orgPage/peopleNames";
import { readAreaNotes, useAreaNotes } from "../orgPage/useAreaNotes";
import { useOrgAreas, type OrgAreas } from "../orgPage/useOrgAreas";
import { useAreasOn } from "../plugins/areasOn";
import { MCP_ENDPOINT } from "../placeholderData";
import { requestAuthority, type Request } from "../settings/organization/projectAuthority";
import { heldBack } from "../settings/organization/seatSettings";
import { readSeatData, type SeatData } from "../settings/organization/useSeatSettings";
import type { OrgProjects } from "./orgProjects";
import { useOrgProjects } from "./useOrgProjects";
import { useOrgDraft } from "./draft";
import { buildModel, type OrgHolder, type OrgMetric, type OrgModel } from "./model";
import type { Reading } from "./readingWords";

/** How often what waits is read again while the app is open. */
export const LIVE_EVERY_MS = 60_000;

export type OrgRead = { readonly kind: "loading" } | { readonly kind: "failed"; readonly said: string } | { readonly kind: "ready"; readonly model: OrgModel };

export interface OrgData {
  readonly read: OrgRead;
  /** Off, positions are drawn alone and no area is offered. */
  readonly areasOn: boolean;
  /** The areas could not be read, so positions are drawn alone. */
  readonly areasFailed: boolean;
  /** The chart as the door answered it: the versions and grants a publish needs. */
  readonly seats: SeatData | null;
  readonly live: OrgLiveSnapshot | null;
  readonly replay: OrgLiveIO["replay"] | undefined;
  /** Everyone and every bot a position can be given to. */
  readonly holders: readonly OrgHolder[];
  /** Each holder's open projects. */
  readonly projects: OrgProjects;
  readonly readProjects: () => void;
  /** The latest reading of a metric, judged against the target it has now; null while there is none. */
  readonly reading: (metric: OrgMetric) => Reading;
  /** Every metric the workspace has a note for, by name. */
  readonly metricNames: readonly string[];
  readonly reload: () => Promise<void>;
  readonly send: (request: Request) => Promise<Record<string, unknown>>;
}

const NO_NOTES: readonly ListNote[] = [];
const FAILED = "The chart couldn’t be read.";

/** A metric's reading, wherever a draft has moved it or whatever it calls it: it is read as the area it came from has it. */
export function readingOf(areas: OrgAreas | null, root: string, notes: readonly ListNote[], metric: OrgMetric): Reading {
  const at = metric.id.indexOf("#");
  if (areas === null || AREAS === null || at === -1 || metric.id.startsWith("new:")) return null;
  const seat = AREAS.seatOf(metric.id.slice(0, at), root, notes);
  const was = seat.metrics.find((each) => each.name === metric.id.slice(at + 1));
  return was === undefined ? null : areas.headline(seat, { name: was.name, target: metric.target, ...(metric.proposed ? { proposed: true } : {}) });
}

export function useOrgData(context: { readonly id: string; readonly slug: string }, host: FolderPageHost | undefined, listings: Listings | undefined): OrgData {
  const mint = useConsoleGrant();
  const [round, setRound] = useState(0);
  const [seats, setSeats] = useState<{ data: SeatData | null; said: string } | null>(null);
  const [live, setLive] = useState<OrgLiveSnapshot | null>(null);
  const people = usePeopleNames();
  const io = useOrgLiveIO(context.id);
  const send = useCallback(
    (request: Request) =>
      requestAuthority({
        url: `${new URL(MCP_ENDPOINT).origin}/@${encodeURIComponent(context.slug)}/files/project-authority`,
        workspaceId: context.id,
        request,
        token: async (refresh) => (await mint({ workspaceId: context.id as Id<"workspaces"> }, refresh)).accessToken,
      }) as Promise<Record<string, unknown>>,
    [context.id, context.slug, mint],
  );

  const asked = useRef(0);
  const read = useCallback(async () => {
    const mine = (asked.current += 1);
    const next = await send({ action: "chart", seats: true })
      .then((body) => ({ data: readSeatData(body), said: "" }))
      .catch((issue: unknown) => ({ data: null, said: errorWords(issue, FAILED) }));
    // Only the newest ask is drawn, and one that fails never empties a chart already drawn.
    if (mine === asked.current) setSeats((was) => (next.data === null && was?.data ? was : next));
  }, [send]);
  useEffect(() => {
    void read();
    return () => void (asked.current += 1);
  }, [read]);

  useEffect(() => {
    if (io === undefined) return;
    let current = true;
    // A tab nobody is looking at asks for nothing; coming back to it asks at once.
    let last = 0;
    const ask = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      last = Date.now();
      void io.live().then((next) => void (current && next !== null && setLive(next))).catch(() => undefined);
    };
    ask();
    const timer = setInterval(ask, LIVE_EVERY_MS);
    const stopReturn = onReturnToApp(() => void (Date.now() - last >= LIVE_EVERY_MS && ask()), ["visibilitychange"]);
    return () => {
      current = false;
      stopReturn();
      clearInterval(timer);
    };
  }, [io, round]);

  // Where the gateway says the Areas folder is. The listings know it only once its parent has been opened, so one inside
  // `organization/` was taken for `areas`, and every position was drawn with none (Seyi, 2026-12-25).
  const root = seats?.data?.areasRoot ?? areasFolderNow();
  const areasOn = useAreasOn();
  const areaNotes = useAreaNotes(areasOn === true ? host?.source : undefined, root, round);
  const notes = areaNotes.kind === "ready" ? areaNotes.notes : NO_NOTES;
  const chart = seats?.data?.chart ?? null;
  const positions = useMemo(() => {
    const held = seats?.data?.held ?? [];
    return (chart?.positions ?? []).map((position) => ({ ...position, noteWritable: position.noteWritable === true && !heldBack(chart!.positions, position.id, held),
      // Off, a position holds none here, or its areas would look unread and keep it from being removed.
      ...(areasOn === true ? {} : { areas: [] }) }));
  }, [chart, seats, areasOn]);
  const areas = useOrgAreas(positions, root, areaNotes.kind === "ready" ? notes : null, host, listings);
  const metrics = areas?.metrics;
  const model = useMemo(
    () => (chart === null || areasOn === "pending" || areaNotes.kind === "loading" ? null : buildModel({ positions, root, notes, metrics: metrics ?? [], people, live })),
    [chart, areasOn, areaNotes.kind, positions, root, notes, metrics, people, live],
  );
  // Asked for by every card each time it is drawn, so each is worked out once for what was read.
  const reading = useMemo(() => {
    const made = new Map<string, Reading>();
    return (metric: OrgMetric): Reading => {
      const key = `${metric.id}|${metric.target ?? ""}|${metric.proposed}`;
      if (!made.has(key)) made.set(key, readingOf(areas, root, notes, metric));
      return made.get(key)!;
    };
  }, [areas, root, notes]);

  const holders = useMemo(() => {
    const out = new Map<string, OrgHolder>();
    for (const [id, name] of people) out.set(id, { id, name, kind: "human" });
    for (const bot of live?.bots ?? []) out.set(bot.handle, { id: bot.handle, name: bot.name ?? bot.handle, kind: "bot" });
    for (const seat of model?.seats ?? []) if (seat.holder !== null && !out.has(seat.holder.id)) out.set(seat.holder.id, seat.holder);
    return [...out.values()].sort((a, b) => a.name.replace(/^@/, "").localeCompare(b.name.replace(/^@/, "")));
  }, [people, live, model]);

  const source = host?.source;
  const { projects, again: readProjects } = useOrgProjects(source, holders);
  const reload = useCallback(async () => {
    setSeats((was) => (was?.data ? was : null));
    await Promise.all([read(), source === undefined || areasOn !== true ? null : readAreaNotes(source, root)]);
    setRound((n) => n + 1);
  }, [read, source, areasOn, root]);

  // Published from a page that was closed since: this one may have read the notes before the last of them was written.
  const { published } = useOrgDraft(context.id);
  const seen = useRef(published);
  useEffect(() => {
    if (seen.current === published) return;
    seen.current = published;
    void reload();
  }, [published, reload]);

  const metricNames = useMemo(() => [...new Set((metrics ?? []).map((metric) => metric.name))].sort((a, b) => a.localeCompare(b)), [metrics]);
  const answer: OrgRead = model !== null ? { kind: "ready", model } : seats !== null && seats.data === null ? { kind: "failed", said: seats.said } : { kind: "loading" };
  return { read: answer, areasOn: areasOn !== false, areasFailed: areaNotes.kind === "failed", seats: seats?.data ?? null, live, replay: io?.replay, holders, projects, readProjects, reading, metricNames, reload, send };
}

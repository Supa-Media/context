/**
 * The seat settings panel's reads and writes. Every write is one an agent can make the same way: the position note
 * and the bot card through the note writer (with the etag it read, so a concurrent edit is caught), and the chart
 * through `project_authority` configure (with the version it read).
 *
 * The note is the seat: who holds it is its `actor`, and the change counts on the next read, whoever saved it
 * (docs/decisions/identity-and-access/org-chart-is-the-notes.md). An owner's save also tidies the owner's grants,
 * dropping assistant powers left with a vacant end; nobody else changes the grants.
 */

import { errorWords } from "../../files/browser/errorWords";
import type { Id } from "@context/convex/_generated/dataModel";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { properties, splitNote } from "../../files/frontmatter";
import { useReadNote } from "../../files/useReadNote";
import { useWriteNote } from "../../files/useWriteNote";
import { MCP_ENDPOINT } from "../../placeholderData";
import type { ConsoleContext } from "../../types";
import { writePositionFields } from "./PositionNoteForm";
import { requestAuthority, type Request } from "./projectAuthority";
import {
  chartForConfigure,
  findPosition,
  linksAfterSeats,
  resolveSelection,
  withPower,
  type Power,
  type PowerLink,
  type SeatChart,
  type SeatSelection,
} from "./seatSettings";

export type SeatData = {
  chart: SeatChart;
  version: number;
  stale: boolean;
  held: string[];
  cards: Record<string, string>;
  /** The Areas folder's path, which each position's `areas` are under; absent from an older gateway. */
  areasRoot?: string;
};
export type BotCardState = { path: string; etag: string; props: Record<string, string> };

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

export function readSeatData(body: Record<string, unknown>): SeatData {
  const chart = body.chart as SeatChart | null;
  const version = body.version;
  if (
    typeof version !== "number" ||
    !Number.isInteger(version) ||
    (chart !== null && (!Array.isArray(chart?.positions) || !Array.isArray(chart.links) || !chart.authorizedHumans))
  )
    throw new Error("The workspace returned an unreadable chart.");
  const cards: Record<string, string> = {};
  if (body.cards && typeof body.cards === "object")
    for (const [actor, path] of Object.entries(body.cards as Record<string, unknown>))
      if (typeof path === "string") cards[actor] = path;
  return {
    chart: chart ?? { positions: [], links: [], rules: [], authorizedHumans: {} },
    version,
    stale: body.authorityStale === true,
    held: strings(body.held),
    cards,
    ...(typeof body.areasRoot === "string" && body.areasRoot !== "" ? { areasRoot: body.areasRoot } : {}),
  };
}

export function cardProps(text: string): Record<string, string> {
  return Object.fromEntries(properties(splitNote(text).frontmatter).map(({ key, value }) => [key, value]));
}

/**
 * The last chart and card the panels on one page read: pressing the next person or bot draws their panel at once from
 * what is already in hand, then the fresh read replaces it (Dev2, Dec 16: "it loads and looks less crazy"). The page
 * owns it (`organization/page/OrgViews.tsx`), so it lives as long as the page and is never shared between readers.
 */
export type SeatReads = { data: Map<string, SeatData>; cards: Map<string, BotCardState | null> };
export function seatReads(): SeatReads {
  return { data: new Map(), cards: new Map() };
}

export function useSeatSettings(context: Pick<ConsoleContext, "id" | "slug" | "role">, selection: SeatSelection, kept?: SeatReads) {
  const selectionKey = `${selection.kind}:${selection.id}`;
  const mint = useConsoleGrant();
  // Kept in refs so a reader that is a new function each render never reloads the chart in a loop.
  const readNow = useReadNote({ peek: true });
  const writeNow = useWriteNote();
  const io = useRef({ read: readNow, write: writeNow });
  io.current = { read: readNow, write: writeNow };
  const read: typeof readNow = useCallback(((args: Parameters<typeof readNow>[0]) => io.current.read(args)) as typeof readNow, []);
  const write: typeof writeNow = useCallback(((args: Parameters<typeof writeNow>[0]) => io.current.write(args)) as typeof writeNow, []);
  const cardKey = `${context.id}|${selectionKey}`;
  const seen = useRef(kept ?? seatReads()).current;
  const [data, setData] = useState<SeatData | null>(() => seen.data.get(context.id) ?? null);
  const [card, setCard] = useState<BotCardState | null>(() => seen.cards.get(cardKey) ?? null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const workspaceId = context.id as Id<"workspaces">;

  const send = useCallback(
    (request: Request) =>
      requestAuthority({
        url: `${new URL(MCP_ENDPOINT).origin}/@${encodeURIComponent(context.slug)}/files/project-authority`,
        workspaceId: context.id,
        request,
        token: async (refresh) => (await mint({ workspaceId }, refresh)).accessToken,
      }),
    [context.id, context.slug, mint, workspaceId],
  );
  const fetchData = useCallback(async () => readSeatData(await send({ action: "chart", seats: true })), [send]);

  const loadCard = useCallback(
    async (next: SeatData) => {
      const { actor } = resolveSelection(next.chart.positions, selection);
      const path = actor ? next.cards[actor] : undefined;
      if (!path) return null;
      const note = await read({ workspaceId, path });
      if (note.encrypted || typeof note.text !== "string" || typeof note.etag !== "string") return null;
      return { path, etag: note.etag, props: cardProps(note.text) };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the selection is compared by its key
    [selectionKey, read, workspaceId],
  );

  /** Runs one change at a time, then reloads the chart and the card so the panel shows what was saved. */
  const run = useCallback(
    async (change: ((now: SeatData) => Promise<string | void>) | null) => {
      if (pending.current) return;
      pending.current = true;
      setBusy(true);
      setError("");
      try {
        const now = await fetchData();
        const said = change ? await change(now) : undefined;
        const next = change ? await fetchData() : now;
        const nextCard = await loadCard(next);
        seen.data.set(context.id, next);
        seen.cards.set(cardKey, nextCard);
        if (!live.current) return;
        setData(next);
        setCard(nextCard);
        if (said) setError(said);
      } catch (issue) {
        if (live.current) setError(errorWords(issue, "The workspace couldn’t complete this change."));
      } finally {
        pending.current = false;
        if (live.current) setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `cardKey` is the workspace and selection, which `loadCard` already keys
    [fetchData, loadCard],
  );

  useEffect(() => {
    void run(null);
  }, [run]);

  async function writeFields(path: string, etag: string, fields: Record<string, string | null>) {
    const note = await read({ workspaceId, path });
    if (note.encrypted || note.etag !== etag) throw new Error("That note changed. The panel reloaded it; try again.");
    const text = writePositionFields(note.text, fields);
    if (text !== note.text) await write({ workspaceId, path, text, expectedEtag: etag });
  }

  const owner = context.role === "owner";

  /** Gives `seatId` to `holder`, or leaves it vacant with null. */
  const moveSeat = (seatId: string, holder: string | null) =>
    run(async (now) => {
      const seat = findPosition(now.chart.positions, seatId);
      if (!seat?.path || !seat.etag || seat.noteWritable !== true) throw new Error("You can’t change this seat’s note.");
      // The owner's grants as read before the holder changes.
      const grants = now.stale ? null : now.chart;
      await writeFields(seat.path, seat.etag, { actor: holder });
      if (!grants || now.version === 0) return now.stale ? "Saved. Decision grants stay paused until the position notes are fixed in Organization settings." : undefined;
      if (!owner) return undefined;
      const after = await fetchData();
      const { links, dropped } = linksAfterSeats(grants.links, after.chart.positions);
      await send({
        action: "configure",
        chart: chartForConfigure({ ...grants, positions: after.chart.positions }, links),
        expectedVersion: now.version,
      });
      return dropped.length ? `Saved. Assistant powers on ${dropped.map((d) => `${d.from} for ${d.to}`).join(", ")} ended with the seat.` : undefined;
    });

  /** Turns one assistant power on or off on chart link `index`. Owners only: it publishes the owner's grants. */
  const setPower = (index: number, power: Power, on: boolean) =>
    run(async (now) => {
      if (!owner) throw new Error("Only a workspace owner can change assistant powers.");
      if (now.stale) throw new Error("Decision grants are paused. Fix the position notes in Organization settings first.");
      const links: PowerLink[] = withPower(now.chart.links, index, power, on);
      await send({ action: "configure", chart: chartForConfigure(now.chart, links), expectedVersion: now.version });
    });

  /** Writes lines on the bot's card (pause, how it runs). */
  const writeCard = (fields: Record<string, string | null>) =>
    run(async (now) => {
      const fresh = await loadCard(now);
      if (!fresh || (card && fresh.etag !== card.etag)) throw new Error("The bot’s card changed. The panel reloaded it; try again.");
      await writeFields(fresh.path, fresh.etag, fields);
    });

  return { data, card, error, busy, owner, reload: () => run(null), moveSeat, setPower, setCardFields: writeCard };
}

export type SeatSettingsIO = {
  data: SeatData | null;
  card: BotCardState | null;
  error: string;
  busy: boolean;
  owner: boolean;
  reload: () => Promise<void>;
  moveSeat: (seatId: string, holder: string | null) => Promise<void>;
  setPower: (index: number, power: Power, on: boolean) => Promise<void>;
  setCardFields: (fields: Record<string, string | null>) => Promise<void>;
};

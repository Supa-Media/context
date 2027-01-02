/**
 * The seat settings panel's rules (Supa HQ, Dev2 2026-12-16: "click on a bot to configure its settings, set its
 * seats/positions"). Pure: no React, no storage. The panel reads the chart, decides here, and writes notes and the
 * chart through the same paths an agent uses (`write` on the position note and the bot card, `project_authority`
 * configure for the chart), so nothing here is buttons-only.
 *
 * - A seat is a position note in `organization/positions/`. Taking one writes its `actor:`; leaving one clears it.
 *   Whoever held it before loses it, and the panel says so before saving.
 * - Assistant powers ride on Acts-for links in the published chart (`apps/mcp/src/seats/assistantPowers.js`):
 *   a link `from` the assistant's position `to` the person's, with `powers` and `grantedBy`. The panel turns single
 *   powers on and off on links that exist; the person (`to`) grants them.
 * - A bot's pause and how it runs are its card's lines (`paused:`, `runs_on:`, `runtime:`), read by
 *   `@context/shared` `botPresence` and `botRunner`. A bot on a lent computer (`runs_on: computer`) is one Context
 *   runs: Context starts each run and the computer is only where, so it reads "Context runs it" and choosing that
 *   again changes nothing (it never moves the bot off its computer into the cloud).
 * - A position held on today's route (`CONTEXT_ORG_CORE_HOLD`, Sayo's Product & Growth) is shown and never edited.
 */

import { reachKind } from "@context/shared/src/areaBots.cjs";
import { botRuntime, isPaused } from "@context/shared/src/botPresence.cjs";
import { runsOnCloudflare, runsOnComputer } from "@context/shared/src/botRunner.cjs";
import type { PositionNote } from "./positionNote";
import type { AuthorityLink, Chart } from "@context/organization/host/approvals";

/** What was pressed: a seat (a position, by its id or slug alias) or a bot or person (a position's `actor:`). */
export type SeatSelection = { kind: "position"; id: string } | { kind: "actor"; id: string };

export type SeatPosition = PositionNote & { aliases?: string[] };

export const POWERS = [
  { key: "mail", label: "Mail", detail: "Gets their mail and acts on it" },
  { key: "obligations", label: "Obligations", detail: "Answers and closes asks they owe" },
  { key: "routine", label: "Routine votes", detail: "One vote on routine decisions" },
  { key: "personal", label: "Personal approvals", detail: "Settles their personal approvals as their call" },
] as const;
export type Power = (typeof POWERS)[number]["key"];

export type PowerLink = AuthorityLink & { powers?: string[]; grantedBy?: string; positions?: string[] };
export type SeatChart = Omit<Chart, "positions" | "links"> & { positions: SeatPosition[]; links: PowerLink[] };

const same = (position: SeatPosition, id: string) => position.id === id || (position.aliases ?? []).includes(id);

export function findPosition(positions: readonly SeatPosition[], id: string): SeatPosition | null {
  return positions.find((p) => p.id === id) ?? positions.find((p) => same(p, id)) ?? null;
}

/** Who the panel is about: the actor (null for a vacant seat), what they are, and the seat pressed, if any. */
export function resolveSelection(positions: readonly SeatPosition[], selection: SeatSelection) {
  if (selection.kind === "position") {
    const seat = findPosition(positions, selection.id);
    return { seat, actor: seat?.actor ?? null, kind: seat?.actor ? (seat.kind as "bot" | "human") : null };
  }
  // The office names a holder by handle (`@quill`); a position note names it bare (`quill`).
  const bare = selection.id.replace(/^@/, "");
  const actor = positions.some((p) => p.actor === selection.id) ? selection.id : bare;
  const held = positions.find((p) => p.actor === actor);
  return { seat: null, actor, kind: (held?.kind as "bot" | "human" | undefined) ?? null };
}

export function seatsOf(positions: readonly SeatPosition[], actor: string | null): SeatPosition[] {
  return actor ? positions.filter((p) => p.actor === actor) : [];
}

/** Whether `id`, or a position above it, is held on today's route: shown, never changed here. */
export function heldBack(positions: readonly SeatPosition[], id: string, hold: readonly string[]): boolean {
  const seen = new Set<string>();
  for (let at = findPosition(positions, id); at && !seen.has(at.id); at = at.parent ? findPosition(positions, at.parent) : null) {
    seen.add(at.id);
    if (hold.some((h) => same(at as SeatPosition, h))) return true;
  }
  return false;
}

export type SeatChoice = { id: string; title: string; detail: string; loses: string | null; locked: boolean };

/**
 * The seats `actor` may be given, for the find-in-panel picker (UI guide, bot picker A): vacant ones first, then
 * the held ones, each saying who loses it. A seat of the wrong kind (a bot into a person's seat) is left out; a
 * held-back seat is listed, locked. `name` turns an actor into words.
 */
export function seatChoices(
  positions: readonly SeatPosition[],
  actor: string,
  kind: "bot" | "human" | null,
  query: string,
  hold: readonly string[],
  name: (actor: string) => string,
): { vacant: SeatChoice[]; held: SeatChoice[] } {
  const q = query.trim().toLowerCase();
  const rows = positions
    .filter((p) => p.actor !== actor && (kind === null || p.kind === kind))
    .filter((p) => !q || [p.id, p.title ?? "", ...(p.aliases ?? []), p.actor ? name(p.actor) : ""].some((w) => w.toLowerCase().includes(q)))
    .map((p) => {
      const boss = p.parent ? findPosition(positions, p.parent) : null;
      return {
        id: p.id,
        title: p.title || p.id,
        detail: boss ? `Reports to ${boss.title || boss.id}` : "Reports to nobody",
        loses: p.actor ? name(p.actor) : null,
        locked: heldBack(positions, p.id, hold) || p.noteWritable !== true,
      };
    })
    .sort((a, b) => a.title.localeCompare(b.title));
  return { vacant: rows.filter((r) => r.loses === null), held: rows.filter((r) => r.loses !== null) };
}

/** The position-note lines to write when `actor` takes `seat` (null: leaves it), and who loses it. */
export function seatChange(seat: SeatPosition, actor: string | null) {
  return { path: seat.path, etag: seat.etag, fields: { actor }, loses: seat.actor && seat.actor !== actor ? seat.actor : null };
}

/** Acts-for links from one of `actor`'s bot seats to a person's seat: where its assistant powers sit. */
export function assistantLinks(chart: SeatChart, actor: string | null) {
  if (!actor) return [];
  const mine = new Set(chart.positions.filter((p) => p.actor === actor && p.kind === "bot").map((p) => p.id));
  return chart.links.flatMap((link, index) => {
    const person = findPosition(chart.positions, link.to);
    if (!mine.has(link.from) || person?.kind !== "human") return [];
    return [{ index, link, person, powers: new Set(link.powers ?? []) }];
  });
}

/** `links` with one power turned on or off on link `index`. The person's own seat grants it unless one was named. */
export function withPower(links: readonly PowerLink[], index: number, power: Power, on: boolean): PowerLink[] {
  return links.map((link, i) => {
    if (i !== index) return link;
    const had = link.powers ?? [];
    const powers = on ? [...new Set([...had, power])] : had.filter((p) => p !== power);
    // Keep the order the gateway documents (mail, obligations, routine, personal) so a re-save is a no-op.
    const ordered = POWERS.map((p) => p.key as string).filter((k) => powers.includes(k));
    if (!ordered.length) {
      const { powers: _p, grantedBy: _g, positions: _s, ...rest } = link;
      return rest;
    }
    return { ...link, powers: ordered, grantedBy: link.grantedBy ?? link.to };
  });
}

/**
 * The links to republish after seats change hands. A power needs a bot at one end and a person at the other, so a
 * link left with a vacant end loses its powers (the gateway refuses a chart that keeps them); `dropped` names them
 * so the panel can say so before saving.
 */
export function linksAfterSeats(links: readonly PowerLink[], positions: readonly SeatPosition[]) {
  const dropped: { from: string; to: string }[] = [];
  const next = links.map((link) => {
    if (!link.powers) return link;
    const from = findPosition(positions, link.from);
    const to = findPosition(positions, link.to);
    if (from?.kind === "bot" && from.actor && to?.kind === "human" && to.actor) return link;
    dropped.push({ from: link.from, to: link.to });
    const { powers: _p, grantedBy: _g, positions: _s, ...rest } = link;
    return rest;
  });
  return { links: next, dropped };
}

/** The chart to send to `configure`: the live positions with the grants kept. */
export function chartForConfigure(chart: SeatChart, links: readonly PowerLink[]) {
  return {
    links: [...links],
    rules: chart.rules,
    authorizedHumans: chart.authorizedHumans,
    positions: chart.positions.map(({ id, title, actor, parent, kind, areas, metrics }) => ({ id, title, actor, parent, kind, areas, metrics })),
  };
}

export type RunMode = "managed" | "webhook" | "loop" | "runner";
export const RUN_MODES: { mode: RunMode; label: string }[] = [
  { mode: "managed", label: "Context runs it" },
  { mode: "webhook", label: "Webhook" },
  { mode: "loop", label: "Checks on a timer" },
];

type Props = Record<string, string | undefined>;

/** How a bot's card says it runs. */
export function runModeOf(props: Props): RunMode {
  if (runsOnCloudflare(props) || runsOnComputer(props)) return "managed";
  return botRuntime(props, reachKind(props.reach, props.bot));
}

/** The card lines that make the bot run `mode`, or why it can't from here (it needs setting up on the Bots page). */
export function runModeChange(props: Props, mode: RunMode): { fields: Record<string, string | null> } | { problem: string } {
  const onComputer = runsOnComputer(props);
  const managed = runsOnCloudflare(props) || onComputer;
  // Leaving a computer takes its `computer:` line with it.
  const leave: Record<string, string | null> = managed ? { runs_on: "self-hosted", ...(onComputer ? { computer: null } : {}) } : {};
  if (mode === "managed") {
    // Already run by Context, on a computer: where it runs is chosen on the Bots page, never changed from here.
    if (onComputer) return { fields: {} };
    if (!props.harness || !runsOnCloudflare({ ...props, runs_on: "cloudflare" }))
      return { problem: "Set up how Context runs it on the Bots page first." };
    return { fields: { runs_on: "cloudflare" } };
  }
  if (mode === "webhook") {
    if (reachKind(props.reach, props.bot) !== "webhook") return { problem: "Give it a webhook on the Bots page first." };
    return { fields: { ...leave, runtime: "webhook" } };
  }
  if (mode === "loop") return { fields: { ...leave, runtime: "loop" } };
  return { problem: "The local runner is set up on its person's computer." };
}

export function pausedOf(props: Props): boolean {
  return isPaused(props);
}

/** The card lines that pause or resume a bot. Resuming also clears a `status: paused`. */
export function pauseChange(props: Props, paused: boolean): Record<string, string | null> {
  if (paused) return { paused: "true" };
  return { paused: null, ...((props.status ?? "").trim().toLowerCase() === "paused" ? { status: null } : {}) };
}

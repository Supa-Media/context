/**
 * The org chart's structure, read from the notes and nothing else (Dev, 2026-12-20: "keep the notes as the source of
 * truth for the org chart structure, we should not be duplicating state"). Every reader of the chart, the gateway's
 * (`organizationFiles.js`) and the workspace object's (`workspaceStore/orgChart.js`), runs this one function over the
 * position notes' and area notes' front matter, so the two can never disagree and nothing is published. The object keeps
 * its answer as tables that change with the notes (`workspaceStore/orgTables.js`).
 *
 * A position is `organization/positions/<slug>/about.md` (a flat `<slug>.md` is still read until it moves, and loses
 * to its folder): `kind` (bot or human), `actor`, `reports_to`, `title`, and under CONTEXT_ORG_CORE a permanent `pos:`
 * (pos-N) whose slug stays an alias. A seat's areas come from `<areas>/<name>/about.md` naming it with `position:`.
 * A bot's `actor:` is its mail name, or under CONTEXT_POSITION_ACTOR_LINKS a link to its card (SUPA-321), which only the
 * workspace object turns into the card's mail name (`workspaceStore/actorLinks.js`).
 * Pure.
 */
import { linkTargetOf, parseLinks } from "../links.js";
import { canonicalPositionIds, positionNumber } from "../seats/positionIds.js";
import { positionSlugOf } from "./positionPaths.js";

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A person's handle as a position note says it. */
const HANDLE = /^@[a-z0-9][a-z0-9._-]{0,63}$/i;
const field = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);

/** An `actor:` as text. Front matter reads an unquoted `[[bots/ada/muse/about]]` as a list holding `[bots/ada/muse/about]`. */
export const actorText = (value) =>
  field(Array.isArray(value) && value.length === 1 && /^\[[^\[\]]+\]$/.test(value[0]) ? `[${value[0]}]` : value);

/** Whether a bot seat's `actor:` is written as a link rather than a mail name. */
export const isLinkedActor = (kind, actor) => kind === "bot" && (actorText(actor)?.startsWith("[") ?? false);

/** The path a value that is one link and nothing else names, from the note at `fromPath`; null for anything else. */
export function wholeLinkPath(value, fromPath) {
  const text = value.trim();
  if (!/^(?:\[\[[^\]\n]+\]\]|\[[^\]\n]*\]\([^\n]*\))$/.test(text)) return null;
  const links = parseLinks(text);
  const target = links.length === 1 ? linkTargetOf(links[0], fromPath) : null;
  return target?.kind === "path" ? target.path : null;
}

function removeCycles(positions) {
  const visited = new Set();
  const cyclic = new Set();
  for (const id of positions.keys()) {
    const trail = new Set();
    let next = id;
    while (positions.has(next) && !visited.has(next) && !trail.has(next)) {
      trail.add(next);
      next = positions.get(next).parent;
    }
    if (trail.has(next)) {
      let member = next;
      do {
        cyclic.add(member);
        member = positions.get(member).parent;
      } while (member !== next);
    }
    for (const member of trail) visited.add(member);
  }
  for (const id of cyclic) positions.delete(id);
  return cyclic.size > 0;
}

/**
 * One position note's seat, or `{issue}` when its properties are invalid.
 * @param {{path: string, properties: Record<string, unknown>}} note
 * @param {boolean} numbered whether CONTEXT_ORG_CORE covers the workspace (a `pos:` is the permanent ID)
 */
export function positionOfNote({ path, properties: props }, numbered) {
  const filename = positionSlugOf(path);
  const named = Object.hasOwn(props, "id") ? field(props.id) : filename;
  const pos = numbered && Object.hasOwn(props, "pos") ? positionNumber(props.pos) : undefined;
  if (pos === null) return { issue: "A position note has an invalid pos number." };
  const id = pos ?? named;
  const actor = actorText(props.actor);
  const parent = field(props.reports_to);
  if (!slug.test(id ?? "") || !["bot", "human"].includes(props.kind) || (Object.hasOwn(props, "actor") && !actor) || (parent && !slug.test(parent))) {
    return { issue: "A position note has invalid properties." };
  }
  // Who a person-held seat says holds it, for a page to name them: `actor` is their account, which no page shows.
  const handle = props.kind === "human" && actor ? [field(props.holder), actor].find((name) => HANDLE.test(name ?? "")) : undefined;
  // Its place among the positions beside it, where somebody put them in order (the Organization app). Nothing decides by it.
  const order = Number.parseFloat(props.order);
  return { id, title: field(props.title) ?? id, kind: props.kind, actor, parent, areas: [], metrics: [], path, ...(handle ? { handle } : {}), ...(Number.isFinite(order) ? { order } : {}), ...(pos ? { aliases: [named] } : {}) };
}

/**
 * The chart's positions from the notes' front matter.
 * @param {{path: string, properties: Record<string, unknown>}[]} positionNotes already de-duplicated folder over flat
 * @param {{position: unknown, area: string, metrics: unknown}[]} areaNotes one per area `about.md`
 * @param {boolean} numbered
 * @param {(note: object) => object} [extra] fields to add to each position (the gateway's etag and writability)
 * @param {(note: object, actor: string) => string | null} [actorOf] the mail name a linked `actor:` means; without
 *   one, or where it answers null, the seat is vacant and a `linkIssues` line names it, never another bot's
 * @returns {{positions: object[], issues: string[], linkIssues: string[]}} `issues` make the whole chart untrusted and
 *   hold every grant (`authorityBinding.js`); a link that names no bot empties its own seat and nothing else
 */
export function positionsFromNotes(positionNotes, areaNotes, numbered, extra = () => ({}), actorOf = () => null) {
  const positions = new Map();
  const duplicates = new Set();
  const issues = new Set();
  const linkIssues = new Set();
  for (const note of positionNotes) {
    const seat = positionOfNote(note, numbered);
    if (seat.issue) {
      issues.add(seat.issue);
      continue;
    }
    if (isLinkedActor(seat.kind, seat.actor)) {
      seat.actor = actorOf(note, seat.actor);
      if (seat.actor === null) linkIssues.add(`Position ${seat.id} has an invalid or ambiguous bot card link.`);
    }
    if (positions.has(seat.id)) duplicates.add(seat.id);
    positions.set(seat.id, { ...seat, ...extra(note) });
  }
  if (duplicates.size) issues.add("Position notes use duplicate IDs.");
  for (const id of duplicates) positions.delete(id);
  // `reports_to` and an area's `position:` may name either form; both resolve to the permanent ID.
  const canonical = canonicalPositionIds([...positions.values()]);
  if (canonical.collisions) issues.add("Position IDs and aliases collide.");
  for (const position of positions.values()) position.parent = canonical.of(position.parent);
  if (removeCycles(positions)) issues.add("Position notes contain a reporting cycle.");
  for (const position of positions.values()) {
    if (!positions.has(position.parent)) position.parent = null;
  }
  for (const { position, area, metrics } of areaNotes) {
    const seat = positions.get(canonical.of(position));
    if (!seat) continue;
    seat.areas.push(area);
    const listed = Array.isArray(metrics) ? metrics : [metrics];
    seat.metrics = [...new Set([...seat.metrics, ...listed.map(field).filter(Boolean)])];
  }
  return { positions: [...positions.values()].sort((a, b) => a.id.localeCompare(b.id)), issues: [...issues], linkIssues: [...linkIssues] };
}

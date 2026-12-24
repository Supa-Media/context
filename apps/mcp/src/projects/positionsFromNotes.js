/**
 * The org chart's structure, read from the notes and nothing else (Dev, 2026-12-20: "keep the notes as the source of
 * truth for the org chart structure, we should not be duplicating state"). Every reader of the chart, the gateway's
 * (`organizationFiles.js`) and the workspace object's (`workspaceStore/orgChart.js`), runs this one function over the
 * position notes' and area notes' front matter, so the two can never disagree and nothing is published or stored.
 *
 * A position is `organization/positions/<slug>/about.md` (a flat `<slug>.md` is still read until it moves, and loses
 * to its folder): `kind` (bot or human), `actor`, `reports_to`, `title`, and under CONTEXT_ORG_CORE a permanent `pos:`
 * (pos-N) whose slug stays an alias. A seat's areas come from `<areas>/<name>/about.md` naming it with `position:`.
 * Pure.
 */
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { indexByName, parseLinks, resolveLink } from "../links.js";
import { canonicalPositionIds, positionNumber } from "./positionIds.js";
import { positionSlugOf } from "./positionPaths.js";

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A person's handle as a position note says it. */
const HANDLE = /^@[a-z0-9][a-z0-9._-]{0,63}$/i;
const field = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);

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
  const actor = field(props.actor);
  const parent = field(props.reports_to);
  if (!slug.test(id ?? "") || !["bot", "human"].includes(props.kind) || (Object.hasOwn(props, "actor") && !actor) || (parent && !slug.test(parent))) {
    return { issue: "A position note has invalid properties." };
  }
  // Who a person-held seat says holds it, for a page to name them: `actor` is their account, which no page shows.
  const handle = props.kind === "human" && actor ? [field(props.holder), actor].find((name) => HANDLE.test(name ?? "")) : undefined;
  return { id, title: field(props.title) ?? id, kind: props.kind, actor, parent, areas: [], metrics: [], path, ...(handle ? { handle } : {}), ...(pos ? { aliases: [named] } : {}) };
}

/**
 * The chart's positions from the notes' front matter.
 * @param {{path: string, properties: Record<string, unknown>}[]} positionNotes already de-duplicated folder over flat
 * @param {{position: unknown, area: string, metrics: unknown}[]} areaNotes one per area `about.md`
 * @param {boolean} numbered
 * @param {(note: object) => object} [extra] fields to add to each position (the gateway's etag and writability)
 * @returns {{positions: object[], issues: string[]}}
 */
export function positionsFromNotes(positionNotes, areaNotes, numbered, extra = () => ({}), botNotes = [], actorLinks = false) {
  const cards = botFolders.botCardsOf(botNotes.filter(({ properties }) =>
    (typeof properties?.bot === "string" && properties.bot.trim() !== "") || properties?.kind === "agent"
  ).map(({ path, properties }) => ({ path, props: properties })), "bots");
  const cardByPath = new Map(cards.map((card) => [card.path, card]));
  const names = indexByName(botNotes.map((note) => note.path));
  const positions = new Map();
  const duplicates = new Set();
  const issues = new Set();
  for (const note of positionNotes) {
    const seat = positionOfNote(note, numbered);
    if (seat.issue) {
      issues.add(seat.issue);
      continue;
    }
    if (seat.kind === "bot" && seat.actor && seat.actor.startsWith("[")) {
      const links = parseLinks(seat.actor);
      const isWholeLink = /^(?:\[\[[^\]\n]+\]\]|\[[^\]\n]*\]\([^\n]*\))$/.test(seat.actor);
      const target = actorLinks && isWholeLink && links.length === 1 ? resolveLink(links[0], note.path, names, { strict: true }) : null;
      const card = cardByPath.get(target);
      const mail = card && botFolders.cardMailName(card);
      if (!mail || cards.filter((each) => botFolders.cardMailName(each) === mail).length !== 1) {
        issues.add(`Position ${seat.id} has an invalid or ambiguous bot card link.`);
        seat.actor = null;
      } else {
        seat.actor = mail;
      }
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
  return { positions: [...positions.values()].sort((a, b) => a.id.localeCompare(b.id)), issues: [...issues] };
}

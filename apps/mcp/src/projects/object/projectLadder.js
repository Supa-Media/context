/**
 * Who a project goes up to (SUPA-473; Seyi, 2026-12-25 11:03 PM ET: "Project Area Owner (Person in the seat) (Defaults to
 * Org Lead if no Area) -> Project Owners -> Assignee. For all projects, we should triage it up into the inbox of the
 * lowest owner"). The bots above a project's assignee, lowest first, each once:
 *
 *   1. **Its owners:** every name in `owner:`, by its own name or the position it holds.
 *   2. **Its area's owner:** the bot in the seat that holds the area `area:` names, then each area above it. An area no
 *      seat holds is its own `owner:` line's. The areas folder itself is the last one, so a project whose area is
 *      missing or misspelt still reaches it.
 *   3. **The org lead:** the seat that reports to nobody.
 *   4. **Whoever stands in for the lead,** so one the lead's assistant can't take still has somewhere to go: the bot the
 *      lead's card names for what goes unanswered (`dead_letter:`), then the bots in the seats that report to the lead.
 *
 * A person is never on it: a person's step is the bot acting for them in that area (its `delegate:`), else their
 * executive assistant (their card's `delegate:`). One whose assistant is Tex, or nobody, is passed over, and so is an
 * empty seat, a name that reaches nobody, and a bot whose person may not open the project: it would be on nobody's list.
 * No role or area has a rule of its own.
 */

import areaBots from "../../../../../packages/shared/src/areaBots.cjs";
import { cardsIn } from "../../workspaceStore/asks/looks.js";
import { handleReader, propsOf } from "../../workspaceStore/commentReach.js";
import { positionByIdOrAlias, seatsFromNotes } from "../../workspaceStore/orgChart.js";
import { namesIn } from "../../workspaceStore/lineNames.js";
import { deadLetterOwnerOf, delegateOfPrincipal, principalOf } from "../../workspaceStore/principals.js";
import { botNamed } from "./projectHandoff.js";

const { mailJoinName } = areaBots;
const text = (value) => (typeof value === "string" ? value.trim() : "");
const isPerson = (name, said) => String(said).toLowerCase().includes(`@${name.toLowerCase()}`);

/** The area folders `said` names under `root`, itself first and the areas folder last, each as its path below `root` ("" for that one). */
export function areasUp(said, root) {
  const above = [""];
  const parts = text(said).replace(/^\/+|\/+$/g, "").replace(/\/about\.md$/i, "").split("/").filter((part) => part !== "");
  // `area:` is written from the workspace, from an older place of the areas folder, or from the areas folder itself.
  const folder = text(root).split("/").pop().toLowerCase();
  const at = parts.findIndex((part) => part.toLowerCase() === folder);
  const below = at >= 0 ? parts.slice(at + 1) : parts;
  below.forEach((_, i) => above.unshift(below.slice(0, i + 1).join("/")));
  return above;
}

/** The seat that reports to nobody, or the one with the most seats under it when several do. */
export function leadSeat(seats) {
  const byId = new Map(seats.map((seat) => [seat.id, seat]));
  const under = new Map();
  for (const seat of seats) {
    let top = seat;
    for (let i = 0; i < seats.length && byId.has(top.parent); i += 1) top = byId.get(top.parent);
    under.set(top, (under.get(top) ?? 0) + 1);
  }
  return [...under].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/**
 * `(props, path) => string[]`, the ladder of the project at `path` from its front matter, as bot mail names. `seats` and an area's front
 * matter are read once, so one of these serves a whole list.
 *
 * @param {{seats: any[], areasRoot: string | null, areaProps: (folder: string) => any, botOf: (name: string) => string | null,
 *   assistantOf: (handle: string) => string | null, standInOf?: (handle: string) => string | null, reads?: (bot: string, path: string) => boolean}} deps `areaProps`: an area folder's `about.md` front matter, or null
 */
export function projectLadder({ seats, areasRoot, areaProps, botOf, assistantOf, standInOf = () => null, reads = () => true }) {
  const kept = new Map();
  const areaOf = (below) => {
    if (!kept.has(below)) kept.set(below, areaProps(below === "" ? areasRoot : `${areasRoot}/${below}`) ?? null);
    return kept.get(below);
  };
  const lead = leadSeat(seats);

  /** The bot `seat` is worked by: the one in it, or for a person's `acting`, else their assistant. */
  function ofSeat(seat, acting = null) {
    if (!seat?.actor) return null;
    if (seat.kind === "bot") return botOf(seat.actor);
    return acting ?? (seat.handle ? assistantOf(seat.handle) : null);
  }
  /** `said` is the line `name` was read from: one it writes `@name` is a person, never the bot of that name. */
  function ofName(name, said) {
    const own = isPerson(name, said) ? null : botOf(name);
    if (own !== null) return own;
    const wanted = mailJoinName(name.replace(/^role\s*:\s*/i, ""));
    const seat = positionByIdOrAlias(seats, wanted) ?? seats.find((each) => typeof each.title === "string" && mailJoinName(each.title) === wanted);
    return seat ? ofSeat(seat) : assistantOf(name);
  }
  function ofArea(below) {
    const props = areaOf(below);
    if (props?.area === false) return null;
    const acting = text(props?.delegate) === "" ? null : botOf(props.delegate);
    const seat = below === "" ? undefined : seats.find((each) => each.areas?.some((area) => area.toLowerCase() === below.toLowerCase()));
    if (seat) return ofSeat(seat, acting);
    const owner = namesIn(props?.owner)[0];
    if (owner === undefined) return null;
    return (isPerson(owner, props.owner) ? acting : null) ?? ofName(owner, props.owner) ?? acting;
  }

  return (props, path = null) => {
    const found = namesIn(props?.owner).map((name) => ofName(name, props.owner));
    if (text(areasRoot) !== "") found.push(...areasUp(props?.area, areasRoot).map(ofArea));
    found.push(ofSeat(lead));
    if (lead?.handle) found.push(standInOf(lead.handle));
    if (lead !== null) found.push(...seats.filter((seat) => seat.parent === lead.id && seat.kind === "bot").map((seat) => ofSeat(seat)));
    return [...new Set(found.filter((bot) => bot !== null && (path === null || reads(bot, path))))];
  };
}

/** The workspace object's own: `projectLadderNow()` reads the chart and answers for a list, `projectLadder(props, path)` for one project. */
export function projectLadderHere(store) {
  const now = () => {
    const cards = cardsIn(store);
    // One reader a person for the whole list: making one reads their grants and groups, too much to do for every project.
    const readers = new Map();
    const people = new Map();
    const readerOf = (bot) => {
      if (!people.has(bot)) people.set(bot, principalOf(store.areaRoutines?.bots, bot));
      const person = people.get(bot);
      if (!readers.has(person)) readers.set(person, person === null || !store.commentPings ? () => true : handleReader(store, store.commentPings, person));
      return readers.get(person);
    };
    return projectLadder({
      seats: seatsFromNotes(store.sql),
      areasRoot: store.areasRootNow?.() ?? null,
      areaProps: (folder) => propsOf(store.facts, `${folder}/about.md`),
      botOf: (name) => botNamed(name, { bots: store.areaRoutines?.bots }),
      assistantOf: (handle) => (cards === null ? null : delegateOfPrincipal(cards, handle)),
      standInOf: (handle) => (cards === null ? null : deadLetterOwnerOf(cards, handle)),
      // Only a plain no counts: where this object can't tell, the project goes up rather than nowhere.
      reads: (bot, path) => readerOf(bot)(path) !== false,
    });
  };
  return { projectLadderNow: now, projectLadder: (props, path) => now()(props, path) };
}

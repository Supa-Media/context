/**
 * Retiring delegate lines at cutover (SUPA-228 Step 0, "Delegation"; `projects/organization-and-authority/brief.md`).
 *
 * Once the published chart names an Executive assistant with a person's `mail` power, that assistant is the person's
 * seat: it replaces their person card's `delegate:` line and, since a seat comes before an area's own line, every
 * `delegate:` line on an area they own. A person with no such assistant keeps today's lines, read only until their
 * cutover. A position that is, or sits under, one in `CONTEXT_ORG_CORE_HOLD` cuts nobody over.
 *
 * Human positions carry account ids, not handles, so a person is matched through the assistant's bot card: only an
 * assistant whose card belongs to the person is ever their seat, as a delegate line only ever named their own bot.
 * Editing a position's text can never send one person's mail to another person's bot.
 */
import { assistantWithPower } from "./assistantPowers.js";

const MAX_HOPS = 16;

/** The mail names of every assistant holding the `mail` power for some held human position outside `hold`. */
export function mailAssistants({ positions, links }, { hold = [], now }) {
  if (!Array.isArray(positions) || !Array.isArray(links) || !Number.isFinite(now)) return [];
  const list = positions.map((p) => ({ ...p, parent: p.parent ?? null, areas: p.areas ?? [] }));
  const byId = new Map(list.map((p) => [p.id, p]));
  const held = (start) => {
    for (let seat = start, hops = 0; seat && hops <= MAX_HOPS; seat = seat.parent ? byId.get(seat.parent) : null, hops++)
      if ([seat.id, ...(seat.aliases ?? [])].some((name) => hold.includes(name))) return true;
    return false;
  };
  const found = new Set();
  for (const position of list) {
    if (position.kind !== "human" || !position.actor || held(position)) continue;
    const assistant = assistantWithPower(list, links, position.id, "mail", now);
    if (assistant?.kind === "bot" && assistant.actor) found.add(assistant.actor);
  }
  return [...found];
}

/**
 * The person's cut-over seat: the one assistant among `candidates` whose bot belongs to `handle`, or null (none, or
 * two, which fails back to today's line). `ownerOf(mail)` answers the `@handle` a bot's card belongs to.
 */
export function cutOverSeat(candidates, handle, ownerOf) {
  const who = typeof handle === "string" ? handle.trim().toLowerCase().replace(/^@*/, "@") : "";
  if (who === "@") return null;
  const mine = candidates.filter((mail) => String(ownerOf(mail) ?? "").toLowerCase() === who);
  return mine.length === 1 ? mine[0] : null;
}

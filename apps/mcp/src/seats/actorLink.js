/**
 * A position's `actor:` as its note writes it: a bot's mail name, or a link to the bot's card (SUPA-321;
 * `docs/decisions/identity-and-access/position-actor-links.md`). Pure.
 */
import { linkTargetOf, parseLinks } from "../links.js";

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

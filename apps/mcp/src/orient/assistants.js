/**
 * The words orient uses for the bot acting for an area's owner (Seyi, 2026-12-23: "delegate has been replaced by
 * executive assistant"). It is the owner's executive assistant when their person card's `delegate:` line names it, and
 * otherwise a bot that acts for them in that area only. The note keys, arguments and routing are still `delegate`.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import { factProps } from "../tree/facts.js";

const { isAssistant } = areaRoutines;

const word = (value) => (typeof value === "string" ? value.trim() : "");

/** The handle whose person card `path` is (`areas/people/seyi.md` → `@seyi`), or null for any other note. */
export function personCardHandle(root, path) {
  const prefix = `${String(root ?? "").replace(/\/+$/, "")}/people/`;
  if (typeof path !== "string" || !path.toLowerCase().startsWith(prefix.toLowerCase())) return null;
  const rest = path.slice(prefix.length);
  const match = /^([a-z0-9][a-z0-9._-]{0,63})\.md$/i.exec(rest);
  return match === null ? null : `@${match[1].toLowerCase()}`;
}

/** The person cards (`<areas>/people/<handle>.md`) among `entries`. */
export function personCards(entries, areasRoot) {
  return entries.map(({ key }) => key).filter((key) => personCardHandle(areasRoot, key) !== null);
}

/** Each person's executive assistant as their card names it (`@seyi` → "Grok Bot"). `props` is front matter by path. */
export function assistantsOf(props, areasRoot) {
  const out = new Map();
  for (const [path, { properties }] of props) {
    const handle = personCardHandle(areasRoot, path);
    if (handle !== null && properties?.kind === "person" && word(properties.delegate) !== "") out.set(handle, word(properties.delegate));
  }
  return out;
}

/** `assistantsOf` for a caller that has not read the cards; empty when the facts cannot answer. */
export async function readAssistants(store, entries, areasRoot) {
  const cards = personCards(entries, areasRoot);
  const props = new Map();
  if (cards.length > 0) for (const [path, fact] of (await factProps(store, cards)) ?? []) if (fact.props) props.set(path, fact.props);
  return assistantsOf(props, areasRoot);
}

/** Whether `bot` is `owner`'s executive assistant. */
export const assists = (assistants, owner, bot) => isAssistant(bot, assistants?.get(word(owner).toLowerCase()));

/** "executive assistant Grok Bot", or "Steve Jobs acting for them": the bot after an area's owner in one line. */
export const actingWords = (assistant, bot) => (assistant ? `executive assistant ${bot}` : `${bot} acting for them`);

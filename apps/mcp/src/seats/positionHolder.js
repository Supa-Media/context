// Which bot a position's note says holds it, for mail, for a routine and for what an app asks of a seat.
import { isLinkedActor } from "./actorLink.js";

/** A position's folder. */
export const SEAT = /^organization\/positions\/[a-z0-9][a-z0-9-]{0,62}$/;

/** Whether `area` is a position's folder rather than an area. */
export function isPositionFolder(area) {
  return typeof area === "string" && SEAT.test(area);
}

/**
 * The bot that holds a position, from its note's properties (the facts' JSON): its `actor:`, else `holder:`. Null for a
 * person's seat (`kind: human`, or a holder written `@name`), Tex, or nobody. `linked()` answers an `actor:` written as
 * a link to the bot's card (`workspaceStore/orgChart.js` `seatActorAt`); one that names no bot is nobody's, whatever `holder:` says.
 */
export function positionHolderBot(propsJson, linked = () => null) {
  let properties;
  try {
    properties = JSON.parse(propsJson ?? "null")?.properties ?? {};
  } catch {
    return null;
  }
  const word = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
  if (String(properties.kind ?? "").trim().toLowerCase() === "human") return null;
  const bot = isLinkedActor("bot", properties.actor) ? word(linked()) : word(properties.actor) ?? word(properties.holder);
  if (bot === null || bot.startsWith("@") || bot.toLowerCase() === "tex") return null;
  return bot;
}

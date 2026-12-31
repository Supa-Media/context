/**
 * An area's `about.md` as the gateway tells bots of it, from that note's lines alone.
 *
 * It answers three cases differently from the app (`seat.js`), and both keep their answer until somebody decides
 * otherwise. `tests/bothReadings.test.mjs` holds each one:
 *
 * 1. a delegate is said only for a person owner: a bot's area has none;
 * 2. `area: false` beside a seat's lines is still listed (`statesSeat`): its owner's routines still run, so they are told;
 * 3. a folder that says nothing of a seat isn't.
 */

import areaBots from "../../shared/src/areaBots.cjs";
import areaLines from "../../shared/src/areaLines.cjs";

const { knownModes } = areaBots;
const { list, parseMetric, text } = areaLines;

/** People are @handles; a bot or Tex is a name. */
export function isPerson(word) {
  return typeof word === "string" && word.trim().startsWith("@");
}

/** The area's one metric as its line; a `target:` line wins over a target in `metric:`, as in the app. Null when it says none. */
export function metricLineOf(properties) {
  const one = text(properties?.metric);
  if (one !== "") return text(properties?.target) ? `${parseMetric(one).name} · target ${text(properties.target)}` : one;
  return list(properties?.metrics)[0] ?? null;
}

/**
 * The same line as an area's context says it (`orient/areaContext.js`): the first of `metrics:` or nothing, so a blank
 * first item says none there while `metricLineOf` goes on to the next.
 */
export function firstMetricLineOf(properties) {
  return text(properties?.metric) === "" ? text(properties?.metrics) || null : metricLineOf(properties);
}

/**
 * What the lines say of the seat. `seats` is each person owner's own delegate, by handle, which wins over the area's
 * line while it is on (SUPA-194); `seated` is whether it did.
 */
export function seatSays(properties, seats = null) {
  const props = properties ?? {};
  const owner = text(props.owner);
  const seated = isPerson(owner) ? seats?.get(owner.toLowerCase()) || null : null;
  return {
    owner: owner || null,
    // The one bot (or Tex) acting for a person owner here (the owner, 2026-11-25); a bot-owned area has none.
    delegate: isPerson(owner) ? seated || text(props.delegate) || text(props.helper) || null : null,
    seated: seated !== null,
    modes: knownModes(Array.isArray(props.modes) ? props.modes : list(props.modes).flatMap((line) => line.split(","))),
    metric: metricLineOf(props),
    approvals: list(props.approvals),
  };
}

/** The bot an area sends work to: a bot owner, or a person owner's one delegate (never Tex); null otherwise. */
export function botOfSeat(properties) {
  const owner = text(properties?.owner);
  if (owner === "") return null;
  const bot = isPerson(owner) ? text(properties?.delegate) || text(properties?.helper) : owner;
  if (bot === "" || isPerson(bot) || bot.toLowerCase() === "tex") return null;
  return bot;
}

/**
 * One delegate seat per person (`projects/delegate-seat`, SUPA-194; asked by Seyi 2026-12-08 8:56 PM ET): a person's
 * person card (`<areas>/people/<handle>.md`) says, with `delegate:`, the one bot of theirs that acts for them, and
 * with `dead_letter:` the bot that takes their missed asks. Every area that person owns is reached through that seat,
 * so areas stop carrying `delegate:` lines of their own. This reverses the 2026-11-25 "one delegate per area" decision
 * (`docs/decisions/app-and-console/area-bots.md`).
 *
 * Behind `CONTEXT_DELEGATE_SEAT`: "on" for everyone, or a list of handles (`@seyi`) for those people only, so one
 * person's areas move before another's yes is in (`mailRoles.cjs` `seatOn`). Off, nothing here changes anything.
 *
 *   - `manage area { seat, dead_letter }` sets the connection's own person's seat; never anyone else's.
 *   - `manage area { delegate }` naming a bot is refused with the fix (`delegateRefusal`); `delegate: null` still
 *     clears an old area line, which is how the lines are migrated away.
 *   - A write that changes `delegate:` or `dead_letter:` on someone else's person card is refused (`seatChangeRefusal`).
 *   - Mail to a role reads the seat first (`seatOfPerson`), as the workspace object does for area mail
 *     (`workspaceStore/botDirectory.js` `seatOf`).
 *
 * Tex may hold the seat too (Seyi, 2026-12-23: "Tex should be able to be my EA"): it is the person's own app, so nothing
 * is routed to it and their asks stay on them, for their Tex to go through.
 *
 * The seat only ever names the person's own bot (`principals.js` `ownedBot`): a card anyone may edit must never send
 * one person's asks to another person's bot.
 */

import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import mailRoles from "../../../../../packages/shared/src/mailRoles.cjs";
import { factProps } from "../../tree/facts.js";
import { noteProperties } from "../../lists/properties.js";
import { toolError, toolText } from "../results.js";
import { areasRootOf, lookUpBot, speakerOf, speakersOf } from "./botCards.js";
import { cutOverSeat, mailAssistants } from "../../organization/assistantSeat.js";
import { withTexSeats } from "../../workspaceStore/orgChart.js";
import { orgRouting } from "../../workspaceStore/positionMail.js";

const { cardMailName, cardName, cardOwner } = botFolders;
const { seatOn } = mailRoles;

/** The fields of a person card that make up the seat. */
export const SEAT_FIELDS = Object.freeze(["delegate", "dead_letter"]);
/**
 * Flag `mcp.orient-batched-reads`: one orient call reads bot cards and the assistants' cards once, looks up area
 * owners' seats a few at a time, and hands over stale lifecycle sheets in one lookup (`projects/lifecycleSweep.js`).
 * Production, run 51229616254 (2026-12-23): `obj:ws.rows.lookup` p50 8.5 s in 27% of orient calls and area seats
 * p50 2.3 s in 19%, each from reads made one after another.
 */
export const ORIENT_BATCHED_READS_FLAG = "mcp.orient-batched-reads";

/** Whether the delegate seat is on for this person (`@handle`), or, with no handle, for anyone at all. */
export const seatsOn = (store, handle) => {
  const setting = store?.env?.CONTEXT_DELEGATE_SEAT;
  if (handle === undefined) return typeof setting === "string" && setting.trim() !== "" && setting.trim().toLowerCase() !== "off";
  return seatOn(setting, handle);
};

const bareHandle = (handle) => {
  const bare = String(handle ?? "").trim().replace(/^@+/, "").toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{0,63}$/.test(bare) ? bare : null;
};

/** `<areas>/people/<handle>.md` for a person handle, or null. */
export function personCardPath(root, handle) {
  const bare = bareHandle(handle);
  return bare === null || typeof root !== "string" || root === "" ? null : `${root.replace(/\/+$/, "")}/people/${bare}.md`;
}

/** The handle whose person card `path` is (`areas/people/seyi.md` → `@seyi`), or null for any other note. */
export function personCardHandle(root, path) {
  const prefix = `${String(root ?? "").replace(/\/+$/, "")}/people/`;
  if (typeof path !== "string" || !path.toLowerCase().startsWith(prefix.toLowerCase())) return null;
  const rest = path.slice(prefix.length);
  const match = /^([a-z0-9][a-z0-9._-]{0,63})\.md$/i.exec(rest);
  return match === null ? null : `@${match[1].toLowerCase()}`;
}

/**
 * A text's front matter value for `field`, read by the same parser the facts layer reads it with (`tree/props.js`), so a
 * repeated key or odd spacing is seen here as the routing sees it (Bug Basher, Dec 9: a second `delegate:` line won,
 * the last one, while a first-line regex saw no change). "" when absent; a list is compared as its JSON.
 */
function frontValue(text, field) {
  const value = noteProperties(typeof text === "string" ? text : "")[field];
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value.trim() : JSON.stringify(value);
}


/**
 * The refusal for a write that changes another person's seat, or null. Only `delegate:` and `dead_letter:` on a
 * person card's path (whatever its `kind:` says) are guarded, and only while the seat is on: the person themself, by their handle now
 * or a former one, may change their own.
 */
export async function seatChangeRefusal(store, path, content, storedBody) {
  if (!seatsOn(store) || typeof path !== "string" || !/\/people\/[^/]+\.md$/i.test(path)) return null;
  const owner = personCardHandle(await areasRootOf(store), path);
  if (owner === null || !seatsOn(store, owner)) return null;
  // Guarded whatever its `kind:` says: dropping the kind line, changing the seat and putting it back was three saves
  // each allowed (Bug Basher, #662 re-QA).
  const changed = SEAT_FIELDS.filter((field) => frontValue(content, field) !== frontValue(storedBody ?? "", field));
  if (changed.length === 0) return null;
  if (speakersOf(store).includes(owner)) return null;
  return `refused: ${changed.join(" and ")} on ${path} ${changed.length === 1 ? "says" : "say"} who ${owner}'s executive assistant and missed-asks bot are, and only ${owner} may change it. Leave ${changed.length === 1 ? "that line" : "those lines"} as ${changed.length === 1 ? "it is" : "they are"}, then try again. Nothing was written.`;
}

/**
 * The seat's mail name for a person, as mail to a role reads it: their person card's `delegate:`, when it names a bot
 * whose card is that person's own. Null when the seat is off, or nobody is named.
 */
export async function seatOfPerson(store, handle) {
  const assistant = await cutOverSeatOf(store, handle);
  if (assistant !== null) return assistant;
  if (!seatsOn(store, handle) || (await texPositionOf(store, handle)) !== null) return null;
  const root = await areasRootOf(store);
  const path = personCardPath(root, handle);
  if (path === null) return null;
  return await seatOnCard(store, handle, (await factProps(store, [path]))?.get(path)?.props?.properties ?? null);
}

/**
 * Whether Tex is this person's assistant: their card says `delegate: Tex`, or Tex holds the position under theirs. Then no
 * bot answers for them, so an area's old `delegate:` line is not read in the seat's place (`mailRoles.cjs` `holderOfArea`).
 */
export async function texSeated(store, handle, properties = undefined) {
  if (!seatsOn(store, handle)) return false;
  if ((await texPositionOf(store, handle)) !== null) return true;
  const path = properties === undefined ? personCardPath(await areasRootOf(store), handle) : null;
  const card = properties ?? (path === null ? null : (await factProps(store, [path]).catch(() => null))?.get(path)?.props?.properties);
  return card?.kind === "person" && String(card.delegate ?? "").trim().toLowerCase() === "tex";
}

/** The seat a person card's `properties` name for `handle`, as `seatOfPerson` reads it, or null. */
async function seatOnCard(store, handle, properties) {
  if (properties === null || properties === undefined || properties.kind !== "person") return null;
  const named = typeof properties.delegate === "string" ? properties.delegate.trim() : "";
  if (named === "" || named.startsWith("@") || named.toLowerCase() === "tex") return null;
  const owner = `@${bareHandle(handle)}`;
  const found = await lookUpBot(store, named, { owner });
  if (!found.card || found.ambiguous || cardOwner(found.card).toLowerCase() !== owner) return null;
  const mail = cardMailName(found.card);
  return typeof mail === "string" && mail !== "" && mail !== "tex" ? { mail, name: cardName(found.card) } : null;
}

/** The org chart, read once per request, or null where it can't be. */
const chartOnce = (store) => (store.seatChart ??= store.mailPositionChart(undefined).then((view) => view ?? null, () => null));

/**
 * The position Tex holds straight under this person's own, which makes Tex their assistant whatever bot their card
 * names (`workspaceStore/texAssistant.js`, the same rule inside the workspace object), or null.
 */
async function texPositionOf(store, handle) {
  // Read where `cutOverSeatOf` reads it, once for both: a chart costs a read of every position note.
  if (!orgRouting(store?.env, store?.actor?.workspaceSlug) || typeof store?.mailPositionChart !== "function") return null;
  const positions = (await chartOnce(store))?.chart?.positions ?? [];
  const who = `@${bareHandle(handle)}`;
  const mine = new Set(positions.filter((seat) => seat.kind === "human" && String(seat.handle ?? "").toLowerCase() === who).map((seat) => seat.id));
  return withTexSeats(positions).find((seat) => seat.tex === true && mine.has(seat.parent)) ?? null;
}

/**
 * The person's Executive assistant holding their `mail` power in the org chart, as `{mail, name}`, or null
 * (`organization/assistantSeat.js`). Found, it retires their person card's and areas' delegate lines. Read once per
 * request; an unavailable or stale chart is null, which leaves today's lines in place.
 */
export async function cutOverSeatOf(store, handle) {
  const routing = orgRouting(store?.env, store?.actor?.workspaceSlug);
  if (!routing || typeof store?.mailPositionChart !== "function") return null;
  store.cutOverCandidates ??= chartOnce(store).then((view) =>
    view?.authorityStale === false && !view.issues?.length && view.chart
      ? mailAssistants({ positions: view.chart.positions ?? [], links: view.chart.links ?? [] }, { hold: routing.hold, now: Date.now() })
      : [],
  );
  const candidates = await store.cutOverCandidates;
  const cardsOf = async () => {
    const cards = new Map();
    for (const mail of candidates) {
      const found = await lookUpBot(store, mail, { byMail: true });
      if (found.card && !found.ambiguous && cardMailName(found.card) === mail) cards.set(mail, found.card);
    }
    return cards;
  };
  // The assistants' cards are the same for every person asked about in this call: read once (`ORIENT_BATCHED_READS_FLAG`).
  const cards = store.orientBatchedReads === true ? await (store.cutOverCards ??= cardsOf()) : await cardsOf();
  const mail = cutOverSeat([...cards.keys()], handle, (name) => cardOwner(cards.get(name)));
  return mail === null ? null : { mail, name: cardName(cards.get(mail)) };
}

/**
 * Each person owner's seat, by handle (`@ana` → "Rex"), for orient's area lines: one read per person, however many
 * areas they own. Empty while the seat is off.
 */
export async function seatNames(store, owners, preloaded = null) {
  const seats = new Map();
  if (!seatsOn(store) && !orgRouting(store?.env, store?.actor?.workspaceSlug)) return seats;
  const people = [...new Set(owners.filter((each) => typeof each === "string" && each.trim().startsWith("@")).map((each) => each.trim().toLowerCase()))];
  if (store?.orientBatchedReads === true) return await seatsTogether(store, people, seats, preloaded);
  for (const owner of people) {
    const seat = await seatOfPerson(store, owner).catch(() => null);
    if (seat !== null) seats.set(owner, seat.name);
    else if (await texSeated(store, owner).catch(() => false)) seats.set(owner, "Tex");
  }
  return seats;
}

/**
 * `seatNames` for one orient call (flag `mcp.orient-batched-reads`): the same answer as `seatOfPerson` per person, with
 * every person card's properties in one read and the bot and assistant cards read once (`botCards.js`, `cutOverSeatOf`),
 * not a listing and a props read per owner.
 */
async function seatsTogether(store, people, seats, preloaded) {
  const cards = [];
  for (const owner of people) {
    const assistant = await cutOverSeatOf(store, owner).catch(() => null);
    if (assistant !== null) seats.set(owner, assistant.name);
    else if (seatsOn(store, owner)) cards.push(owner);
  }
  if (cards.length === 0) return seats;
  const root = await areasRootOf(store);
  const paths = new Map(cards.map((owner) => [owner, personCardPath(root, owner)]).filter(([, path]) => path !== null));
  const missing = [...paths.values()].filter((path) => !preloaded?.has(path));
  const facts = missing.length === 0 ? null : await factProps(store, missing).catch(() => null);
  for (const [owner, path] of paths) {
    const properties = preloaded?.get(path)?.properties ?? facts?.get(path)?.props?.properties ?? null;
    if (await texSeated(store, owner, properties).catch(() => false)) {
      seats.set(owner, "Tex");
      continue;
    }
    const seat = await seatOnCard(store, owner, properties).catch(() => null);
    if (seat !== null) seats.set(owner, seat.name);
  }
  return seats;
}

/**
 * The refusal for `manage area { delegate: "<bot>" }` on an area a person owns whose seat is on, naming the fix. Null
 * otherwise: a bot-owned area is refused elsewhere, and `delegate: null` still takes an old line away.
 */
export function delegateRefusal(store, delegate, owner) {
  if (delegate === undefined || delegate === null || delegate === "") return null;
  if (typeof owner !== "string" || !owner.trim().startsWith("@") || !seatsOn(store, owner.trim())) return null;
  return toolError(
    `refused: a person's executive assistant is their seat now, one bot for every area they own. Set yours with manage area { seat: "${String(delegate).trim()}" } (no area), ` +
      "or pass delegate: null to take an old area line away, then try again.",
  );
}

/**
 * `manage area { seat, dead_letter }`: the connection's own person's delegate seat and missed-asks bot, on their
 * person card. Each names one of their own bots; null takes it away. `change` is `setArea.js`'s front matter writer.
 */
export async function toolSetSeat(store, scope, rules, overrides, args, change) {
  const me = speakerOf(store).toLowerCase();
  if (bareHandle(me) === null) return toolError("refused: this connection acts for no person, so it has no executive assistant to set.");
  const assistant = args.seat ? await cutOverSeatOf(store, me) : null;
  if (assistant !== null) {
    return toolError(
      `refused: the seat setting is retired for ${me}: ${assistant.name} is your executive assistant: it holds your mail power in the organization chart. ` +
        "Change who holds it in the chart (manage project_authority), or pass seat: null to take the old line away.",
    );
  }
  const seated = args.seat && String(args.seat).trim().toLowerCase() !== "tex" ? await texPositionOf(store, me) : null;
  if (seated !== null) {
    return toolError(
      `refused: Tex holds ${seated.title ?? seated.id} (${seated.id}) in the organization chart, and that comes before this seat. ` +
        `Give that position to ${String(args.seat).trim()} instead: change \`actor\` in ${seated.path}.`,
    );
  }
  if (!seatsOn(store, me)) return toolError(`refused: the executive assistant seat is not on for ${me} yet. Say who acts for you in an area with manage area { area, delegate } for now.`);
  if (args.area !== undefined && args.area !== null && args.area !== "") {
    return toolError("invalid: an executive assistant is the person's, for every area they own, so it takes no area. Leave area out, then try again.");
  }
  const root = await areasRootOf(store);
  const path = personCardPath(root, me);
  const changes = [];
  const shown = [];
  for (const [field, said] of [["delegate", args.seat], ["dead_letter", args.dead_letter]]) {
    if (said === undefined) continue;
    const label = field === "delegate" ? "seat" : "dead_letter";
    if (said === null || said === "") {
      changes.push([field, null]);
      shown.push(`${label}: none`);
      continue;
    }
    if (typeof said !== "string" || said.includes("\n")) return toolError(`invalid: ${label} is one bot's name on one line, or null. Pass it that way, then try again.`);
    const name = said.trim();
    if (name.startsWith("@")) return toolError(`refused: a person is never an executive assistant here. Pass one of your own bots as ${label}, then try again.`);
    // Tex is the person's own app, not a bot that checks in: it goes through their asks as them (`principals.js`
    // `texAssists`), and takes no missed ask, which only a bot's own check would ever read.
    if (name.toLowerCase() === "tex") {
      if (field === "dead_letter") return toolError("refused: Tex has no inbox check to find missed asks in. Pass one of your own bots as dead_letter, then try again.");
      changes.push([field, "Tex"]);
      shown.push("seat: Tex, which goes through your asks. They stay on you, and so does your areas' mail");
      continue;
    }
    const found = await lookUpBot(store, name, { owner: me });
    if (found.ambiguous || !found.card) return toolError(`refused: you have no bot called ${name}. Pass one of your own bots, as the bots page lists them, as ${label}, then try again.`);
    if (cardOwner(found.card).toLowerCase() !== me) {
      return toolError(`refused: ${cardName(found.card)} is ${cardOwner(found.card)}'s bot, and a seat is only ever your own bot. Pass one of yours as ${label}, then try again.`);
    }
    changes.push([field, cardName(found.card)]);
    shown.push(`${label}: ${cardName(found.card)} (mail ${cardMailName(found.card)})`);
  }
  if (changes.length === 0) return toolError("invalid: pass seat, dead_letter or both: each one of your own bots, or null.");
  const opened = await factProps(store, [path]);
  const kind = opened?.get(path)?.props?.properties?.kind;
  if (kind !== undefined && kind !== "person") return toolError(`refused: ${path} is not a person card (kind: ${kind}). Fix that note's front matter, then try again.`);
  if (kind === undefined) changes.unshift(["kind", "person"]);
  const wrote = await change(store, scope, rules, overrides, path, changes, { create: true });
  if (wrote.error) return toolError(wrote.error);
  return toolText(`${me}'s executive assistant (${path}): ${wrote.unchanged ? "already so" : "set"}. ${shown.join(" · ")}.${String(args.seat ?? "").trim().toLowerCase() === "tex" ? "" : ` Every area ${me} owns now reaches it.`}`);
}

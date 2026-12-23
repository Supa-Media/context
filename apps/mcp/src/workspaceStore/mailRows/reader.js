/**
 * Who is asking for Agent Mail (SUPA-292), and the names an answer uses. Everything here comes from the session, by way
 * of the gateway: the account (`userId`, as the read is judged by), the grant (whose bound bots this object keeps,
 * `mailBots.js`), the bot a helper works for, and the person's own `@handle`s. A request never says who it is for.
 *
 * A mail line names a side three ways: a bot's or an app's name (`linus`), a person's handle (`@ada`), or a position
 * (`role:pos-3`, `pos-3`, or the slug it had). `idOf` folds a position's ways into one id, its permanent one.
 */

import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { chart, seatOf } from "../positionMail.js";
import { mailBots } from "../mailBots.js";
import { reach } from "../owedList.js";
import { all } from "./walk.js";

const text = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 256;
const MAX_HANDLES = 32;
const { botShownName, cardMailName } = botFolders;
/** Tex signs mail in its own name and has no card. */
const TEX = "tex";

/** Each bot's card by the name its mail is signed with (`botDirectory.js`), an owner folder's before an older flat one. */
function cardsOf(store) {
  let cards = [];
  try {
    cards = store.areaRoutines?.bots?.cards?.() ?? [];
  } catch {
    // Nobody is named by a card that can't be read.
  }
  const byMail = new Map();
  for (const card of cards) {
    const name = cardMailName(card);
    if (!byMail.has(name) || (byMail.get(name).ownerFolder === null && card.ownerFolder !== null)) byMail.set(name, card);
  }
  return { cards, byMail };
}

function seatsOf(sql) {
  try {
    return chart(sql).seats.filter((seat) => seat && typeof seat.id === "string");
  } catch {
    return [];
  }
}

/** The handles this object has seen people sign comments with, by account (`commentPings.js`); [] where it kept none. */
function handlesKept(sql) {
  if (all(sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ws_comment_people'")).length === 0) return [];
  // full-scan-ok: one short row per person in the workspace
  return all(sql.exec("SELECT handle, user_id FROM ws_comment_people")).map((row) => ({ handle: `@${String(row.handle).replace(/^@/, "")}`, account: row.user_id }));
}

/**
 * @param {any} store the workspace object's store
 * @param {{ userId?: string|null, grantId?: string|null, helper?: string|null, handles?: string[] }} fields
 * @param {{ sees: (row: object) => boolean }} judge
 */
export function mailReader(store, fields, judge) {
  const { sql } = store;
  const bots = text(fields.helper) ? [fields.helper] : text(fields.grantId) ? (store.mailBots ??= mailBots(sql)).of(fields.grantId).map((each) => each.bot) : [];
  const person = bots.length === 0 && text(fields.userId) ? fields.userId : null;
  const people = handlesKept(sql);
  const handles = person === null ? [] : [...new Set([...(Array.isArray(fields.handles) ? fields.handles.filter(text).slice(0, MAX_HANDLES) : []), ...people.filter((each) => each.account === person).map((each) => each.handle)])];
  // As an obligation names its debtor: the account or the bots, and a person's handle (`assigneeRoutes.js`).
  const actors = person === null ? bots : [person, ...handles];
  const seats = seatsOf(sql);
  const { mine, team } = reach(seats, actors);
  const directs = new Set(seats.filter((seat) => team.has(seat.id) && mine.has(seat.parent)).map((seat) => seat.id));
  const held = seats.filter((seat) => mine.has(seat.id));

  /** One id for a side however a line writes it: a position's permanent id, or the name as it is. */
  const idOf = (name) => {
    if (!text(name)) return null;
    const role = name.startsWith("role:") ? name.slice(5) : name;
    return seatOf(seats, role)?.id ?? role;
  };
  /** The position notes and bot cards this answer took a name from: judged again by the gateway with the mail notes. */
  const titled = new Set();
  const names = new Set([...(person === null ? bots : handles), ...held.flatMap((seat) => [seat.id, ...(seat.aliases ?? [])])]);
  /** Every way a mail line writes this reader, for a lookup by index. */
  const forms = [...names].flatMap((name) => (name.startsWith("@") ? [name] : [name, `role:${name}`]));
  const isMe = (name) => text(name) && (forms.includes(name) || mine.has(idOf(name)));

  const personOf = (account) => people.find((each) => each.account === account)?.handle ?? null;
  /** The seat an id is, or the one seat that name holds. */
  const seatFor = (id) => {
    const seat = seatOf(seats, id);
    if (seat) return seat;
    const holding = seats.filter((each) => each.actor && each.actor === id);
    return holding.length === 1 ? holding[0] : null;
  };
  let known = null;
  /** The name on a bot's card, or null: it has none, or none this reader may see. */
  const cardName = (name) => {
    known ??= cardsOf(store);
    const card = known.byMail.get(name);
    if (card === undefined || !judge.sees({ path: card.path })) return null;
    titled.add(card.path);
    return botShownName(known.cards, card) || null;
  };
  const botName = (name) => cardName(name) ?? (name === TEX ? "Tex" : null);
  /** Whether a side is an app or a one-off helper: nobody's handle, no position, and no bot with a card. */
  const isApp = (id) => !id.startsWith("@") && seatFor(id) === null && botName(id) === null;
  /**
   * `{id, name, seat, kind}` for an id: a bot by the name on its card, a position by its holder and title, never by an
   * account id. `seat` is "" for a side that holds none and for a position nobody holds, which is named by its title.
   */
  const describe = (id) => {
    const seat = seatFor(id);
    const title = seat !== null && text(seat.title) && judge.sees({ path: seat.path }) ? seat.title : null;
    if (title !== null) titled.add(seat.path);
    const isSeat = seat !== null && (seat.id === id || seat.aliases?.includes(id));
    const human = id.startsWith("@") || (isSeat && seat.kind === "human");
    const holder = !isSeat ? (human ? id : (botName(id) ?? id)) : human ? personOf(seat.actor) : text(seat.actor) ? (botName(seat.actor) ?? seat.actor) : null;
    const vacant = isSeat && !text(seat.actor);
    return { id, name: holder ?? title ?? id, seat: vacant ? "" : (title ?? ""), kind: human ? "person" : isApp(id) ? "app" : "bot" };
  };
  /** The reader's own ids as an answer writes them: their names and each position they hold. */
  const me = [...new Set([...(person === null ? bots : handles), ...mine])];
  return { person, actors, seats, mine, team, directs, forms, me, titled, isMe, isApp, idOf, seatFor, describe };
}

/** The people an answer names, gathered as it is made: `{ id: { id, name, seat, kind } }`. */
export function peopleOf(reader) {
  const people = Object.create(null);
  return {
    people,
    /** The id for a name, remembered for the map; null for nobody or everybody. */
    id(name) {
      const id = reader.idOf(name);
      if (id === null || id === "everyone") return id;
      if (!Object.hasOwn(people, id)) people[id] = reader.describe(id);
      return id;
    },
  };
}

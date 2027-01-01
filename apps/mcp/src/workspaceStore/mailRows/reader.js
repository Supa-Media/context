/**
 * Who is asking for Agent Mail (SUPA-292), and the names an answer uses. Everything here comes from the session, by way
 * of the gateway: the account (`userId`, as the read is judged by), the grant (whose bound bots this object keeps,
 * `mailBots.js`), the bot a helper works for, and the person's own `@handle`s. A request never says who it is for.
 *
 * A mail line names a side three ways: a bot's or an app's name (`linus`), a person's handle (`@ada`), or a position
 * (`role:pos-3`, `pos-3`, or the slug it had). `idOf` folds a position's ways into one id, its permanent one.
 */

import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { seatOf } from "../positionMail.js";
import { mailBots } from "../mailBots.js";
import { reach } from "../owedList.js";
import { texInboxIn } from "../texInbox.js";
import { yourPeople } from "./yourPeople.js";
import { cardsOf, handlesKept, sameChats, seatHeldBy, seatsOf } from "./sameChat.js";

const text = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 256;
const MAX_HANDLES = 32;
const { botShownName } = botFolders;
/** Tex signs mail in its own name and has no card. */
const TEX = "tex";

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
  const yours = yourPeople(seats, mine, directs);

  let known = null;
  const cards = () => (known ??= cardsOf(store));

  /** One id for a side however a line writes it: a position's permanent id, or the name as it is. */
  const idOf = (name) => {
    if (!text(name)) return null;
    const role = name.startsWith("role:") ? name.slice(5) : name;
    const seat = seatOf(seats, role);
    if (seat) return seat.id;
    // A note for two bots is named for them as `bot-<name>`, and so are its sides.
    const bot = role.startsWith("bot-") ? role.slice(4) : null;
    return bot !== null && !cards().byMail.has(role) && cards().byMail.has(bot) ? bot : role;
  };
  /** The position notes and bot cards this answer took a name from: judged again by the gateway with the mail notes. */
  const titled = new Set();
  const names = new Set([...(person === null ? bots : handles), ...held.flatMap((seat) => [seat.id, ...(seat.aliases ?? [])])]);
  /** Every way a mail line writes this reader, for a lookup by index. */
  const forms = [...names].flatMap((name) => (name.startsWith("@") ? [name] : [name, `role:${name}`]));
  /** The positions of this person's that Tex works (`../texInbox.js`), the ways a line names them, and `forms` without those. */
  const texHeld = person !== null && texInboxIn(sql) ? held.filter((seat) => seat.tex === true) : [];
  const texSeats = new Set(texHeld.map((seat) => seat.id));
  const texForms = texHeld.flatMap((seat) => [seat.id, ...(seat.aliases ?? [])]).flatMap((name) => [name, `role:${name}`]);
  const ownForms = forms.filter((form) => !texForms.includes(form));
  const isMe = (name) => text(name) && (forms.includes(name) || forms.includes(idOf(name)) || mine.has(idOf(name)));

  const personOf = (account) => people.find((each) => each.account === account)?.handle ?? null;
  /** The seat an id is, or the one seat that name holds. */
  const seatFor = (id) => {
    const seat = seatOf(seats, id);
    if (seat) return seat;
    return seatHeldBy(seats, id);
  };
  /** The name on a bot's card, or null: it has none, or none this reader may see. */
  const cardName = (name) => {
    const card = cards().byMail.get(name);
    if (card === undefined || !judge.sees({ path: card.path })) return null;
    titled.add(card.path);
    return botShownName(cards().cards, card) || null;
  };
  /** How the bot with this mail name is doing, for a person who may see its card (`../botStates.js`); null for others. */
  const signOf = (name) => {
    const card = person === null ? undefined : cards().byMail.get(name);
    const sign = card === undefined ? null : (store.botStates?.signOf(card, { judge, handles }) ?? null);
    if (sign !== null) titled.add(card.path);
    return sign;
  };
  const botName = (name) => cardName(name) ?? (name === TEX ? "Tex" : null);
  /** Whether a side is an app or a one-off helper: nobody's handle, no position, and no bot with a card. */
  const isApp = (id) => !id.startsWith("@") && seatFor(id) === null && botName(id) === null;
  /**
   * `{id, name, seat, kind, bot?}` for an id: a bot by the name on its card, a position by its holder and title, never by an
   * account id: a person this object never saw sign is named by the handle their position's note gives. `seat` is "" for a side that holds none and for a position nobody holds, which is named by its title.
   */
  const describe = (id) => {
    const seat = seatFor(id);
    const title = seat !== null && text(seat.title) && judge.sees({ path: seat.path }) ? seat.title : null;
    if (title !== null) titled.add(seat.path);
    const isSeat = seat !== null && (seat.id === id || seat.aliases?.includes(id));
    const human = id.startsWith("@") || (isSeat && seat.kind === "human");
    const holder = !isSeat ? (human ? id : (botName(id) ?? id)) : human ? (personOf(seat.actor) ?? (judge.sees({ path: seat.path }) ? (seat.handle ?? null) : null)) : text(seat.actor) ? (botName(seat.actor) ?? seat.actor) : null;
    const vacant = isSeat && !text(seat.actor);
    const bot = human ? null : signOf(isSeat ? seat.actor : id);
    return { id, name: holder ?? title ?? id, seat: vacant || holder === null ? "" : (title ?? ""), kind: human ? "person" : isApp(id) ? "app" : "bot", ...(bot === null ? {} : { bot }) };
  };
  const handlesOf = (account) => people.filter((each) => each.account === account).map((each) => each.handle);
  /** The bot a name in a comment is, by its mail name, or null. */
  const botNamed = (tag) => (cards().byMail.has(tag) ? tag : null);
  /** The mail name of the bot a line is sent to, by its own name or the position it holds; null for anyone else. */
  const botAt = (name) => {
    const id = idOf(name);
    if (id === null || id === "everyone" || id.startsWith("@")) return null;
    const seat = seatOf(seats, id);
    if (!seat) return id;
    return seat.kind === "human" || !text(seat.actor) ? null : seat.actor;
  };
  /** A sender must resolve to an actual bot card. An app may also sign with a bare name. */
  const signerOf = (id) => {
    const name = botAt(id);
    return name === null ? null : botNamed(name);
  };
  /** The reader's own ids as an answer writes them: their names and each position they hold. */
  const me = [...new Set([...(person === null ? bots : handles), ...mine])];
  /** Which chat each note is shown in, the reader's own handles known as well as those kept here. */
  const chats = sameChats(store, { seats, cards, person, people: person === null ? people : [...people, ...handles.map((handle) => ({ handle, account: person }))] });
  return { person, actors, chats, seats, mine, team, directs, yours, forms, ownForms, texForms, texSeats, me, titled, isMe, isApp, idOf, seatFor, botAt, botNamed, signerOf, handlesOf, describe };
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

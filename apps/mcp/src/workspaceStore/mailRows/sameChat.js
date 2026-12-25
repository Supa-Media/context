/**
 * Which chat a mail note belongs to as Agent Mail shows it (SUPA-292): one conversation is one chat, whichever note its
 * lines were written in.
 *
 * Two sides may have written in three places over time: each other's bot folder (`bots/ada/planner/mail/ada.md`), the
 * note for two bot names (`bot-a--bot-b`) and the note for two positions (`pos-1--pos-2`), which is where new mail goes.
 * Where both sides hold a position the chat is the positions'. Two bots with fewer than two positions share the bots'
 * chat, and a person and a bot with none keep the note itself.
 *
 * The key is worked out from the note's place, the org chart and the bot cards, and never from which other notes exist,
 * so it says nothing of one the reader may not see. Rows keep the key they were written with (`shapes.js` `chatOf`): the
 * chart changes, so this is asked at each read.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { botFolderMail, botPairNames, botPairPath, DIRECT_FOLDER } from "../../mail/botPairs.js";
import { chart, seatOf } from "../positionMail.js";
import { texInboxIn } from "../texInbox.js";
import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all } from "./walk.js";

const { mailName } = mail;
const { cardMailName } = botFolders;

/** Each bot's card by the name its mail is signed with (`botDirectory.js`), an owner folder's before an older flat one. */
export function cardsOf(store) {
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

export function seatsOf(sql) {
  try {
    return chart(sql).seats.filter((seat) => seat && typeof seat.id === "string");
  } catch {
    return [];
  }
}

/** The handles this object has seen people sign comments with, by account (`commentPings.js`); [] where it kept none. */
export function handlesKept(sql) {
  if (all(sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ws_comment_people'")).length === 0) return [];
  // full-scan-ok: one short row per person in the workspace
  return all(sql.exec("SELECT handle, user_id FROM ws_comment_people")).map((row) => ({ handle: `@${String(row.handle).replace(/^@/, "")}`, account: row.user_id }));
}

/** The one seat a name holds, or null: none, or several to choose from. */
export function seatHeldBy(seats, name) {
  const holding = seats.filter((each) => each.actor && each.actor === name && each.tex !== true);
  return holding.length === 1 ? holding[0] : null;
}

/**
 * The seat of a bot's own mail with one side. A bot may hold several, and its mail from before positions names none: the
 * one that reports to that side, else the lowest numbered, so the mail stays in one chat when the bot takes another seat.
 */
function seatOfBot(seats, name, isTheirs) {
  const holding = seats.filter((each) => each.actor && each.actor === name && each.tex !== true && NUMBERED.test(each.id)).sort((p, q) => Number(p.id.slice(4)) - Number(q.id.slice(4)));
  return holding.find((each) => isTheirs(each.parent)) ?? holding[0] ?? null;
}

const pairPath = (chat) => `${DIRECT_FOLDER}/${chat}.md`;

/** The two sides a chat is named for (`pos-1--pos-3`, or two bots' mail names), or null for a chat that is a note. */
export function pairOf(chat) {
  const bots = botPairNames(pairPath(chat));
  if (bots !== null) return bots;
  const sides = chat.split("--");
  return sides.length === 2 && sides.every((side) => side !== "") ? sides : null;
}

/** Two positions' chat, the lower number first, as `positionConversations.js` names their note. */
const seatPair = (a, b) => [a, b].sort((p, q) => Number(p.slice(4)) - Number(q.slice(4))).join("--");
const NUMBERED = /^pos-[1-9]\d*$/;

/**
 * @param {any} store the workspace object's store
 * @param {{ seats?: object[], cards?: () => ReturnType<typeof cardsOf>, people?: { handle: string, account: string }[], person?: string | null }} [known]
 *   what the caller already read, and any handles it knows beside those kept here; `person` is
 *   the reader, whose mail to a position Tex holds for them is one chat with their own (`texMail.js`)
 */
export function sameChats(store, known = {}) {
  const { sql, rows } = store;
  const seats = known.seats ?? seatsOf(sql);
  const people = known.people ?? handlesKept(sql);
  let read = null;
  const cards = () => (read ??= known.cards?.() ?? cardsOf(store));
  const named = new Map();

  /** The account a mail name is a person's, or null: nobody's, or two people's. */
  const accountOf = (name) => {
    const accounts = new Set(people.filter((each) => mailName(each.handle) === name).map((each) => each.account));
    return accounts.size === 1 ? [...accounts][0] : null;
  };
  /** Which of a person's positions a bot's mail is with: the one it reports to, else their first. */
  const seatToward = (account, seat) => {
    const held = seats.filter((each) => each.kind === "human" && each.actor === account && each.tex !== true);
    return held.find((each) => each.id === seat.parent) ?? held[0] ?? null;
  };
  const numbered = (a, b) => (a && b && a.id !== b.id && NUMBERED.test(a.id) && NUMBERED.test(b.id) ? seatPair(a.id, b.id) : null);

  /** The seat a bot's mail with another bot is with. */
  const seatBeside = (bot, other) => seatOfBot(seats, bot, (parent) => seatOf(seats, parent)?.actor === other);
  const betweenBots = (a, b) => numbered(seatBeside(a, b), seatBeside(b, a)) ?? botPairNames(botPairPath(a, b))?.map((name) => `bot-${name}`).join("--") ?? null;

  /**
   * Whether a note is one side's mail with a bot, in that bot's own folder and named for that side
   * (`bots/ada/scribe/mail/ada.md`): a chat of two, called by who it is with. `sides()` are the names in it, and a name
   * that is no person's there and no bot's is an app's.
   */
  const isBetweenTwo = (noteId, sides) => {
    const at = botFolderMail(rows.byNoteId(noteId)?.path);
    if (at === null || !cards().cards.some((each) => each.folder === at.folder)) return false;
    return cards().byMail.has(at.name) || sides().some((side) => side.startsWith("@") && mailName(side) === at.name);
  };

  /** The chat of a note in a bot's own folder, or null: it is not one side's mail with that bot. */
  const ofFolder = (path) => {
    const at = botFolderMail(path);
    if (at === null) return null;
    const card = cards().cards.find((each) => each.folder === at.folder);
    if (card === undefined) return null;
    const bot = cardMailName(card);
    const account = accountOf(at.name);
    const other = cards().byMail.has(at.name);
    // A name that is a person's and a bot's could be either.
    if (other === (account !== null)) return null;
    if (other) return betweenBots(bot, at.name);
    const seat = seatOfBot(seats, bot, (parent) => seatOf(seats, parent)?.actor === account);
    return seat === null ? null : numbered(seatToward(account, seat), seat);
  };

  const texSeats = known.person && texInboxIn(sql) ? seats.filter((each) => each.tex === true && each.actor === known.person && NUMBERED.test(each.id)) : [];
  /** The reader's own chat with the other side of mail to a position Tex holds for them; any other chat as it is. */
  const ownChat = (chat) => {
    const pair = texSeats.length === 0 ? null : pairOf(chat);
    const at = pair === null ? -1 : pair.findIndex((side) => texSeats.some((each) => each.id === side));
    const other = at === -1 ? null : seatOf(seats, pair[1 - at]);
    if (!other || other.actor === known.person) return chat;
    return numbered(seatToward(known.person, other), other) ?? chat;
  };

  /** The chat a note is shown in: `chat` is its row's. */
  const of = (noteId, chat) => ownChat(placed(noteId, chat));
  const placed = (noteId, chat) => {
    if (chat !== noteId) {
      const bots = botPairNames(pairPath(chat));
      return (bots === null ? null : betweenBots(...bots)) ?? chat;
    }
    if (!named.has(noteId)) named.set(noteId, ofFolder(rows.byNoteId(noteId)?.path) ?? chat);
    return named.get(noteId);
  };

  /** The mail names a side of a pair may have written under. */
  const namesOf = (side) => {
    const seat = seatOf(seats, side);
    if (!seat) return [side];
    if (typeof seat.actor !== "string" || seat.actor === "") return [];
    return seat.kind === "human" ? people.filter((each) => each.account === seat.actor).map((each) => mailName(each.handle)) : [seat.actor];
  };

  /** Every note row of a chat, seen or not: the caller judges them. */
  const notesOf = (chat) => {
    const columns = `SELECT note_id, chat, last_at, threads, gone, grouped FROM ${T.notes}`;
    const found = new Map(all(sql.exec(`${columns} WHERE chat = ?`, chat)).map((row) => [row.note_id, row]));
    const pair = pairOf(chat);
    if (pair !== null) {
      for (const tex of texSeats) for (const side of pair) if (side !== tex.id && NUMBERED.test(side)) for (const row of all(sql.exec(`${columns} WHERE chat = ?`, seatPair(tex.id, side)))) found.set(row.note_id, row);
      const [left, right] = pair.map((side) => [...new Set(namesOf(side))]);
      for (const a of left) {
        for (const b of right) {
          const bots = botPairNames(botPairPath(a, b));
          const between = bots === null ? null : bots.map((name) => `bot-${name}`).join("--");
          if (between !== null && between !== chat) for (const row of all(sql.exec(`${columns} WHERE chat = ?`, between))) found.set(row.note_id, row);
          for (const [bot, other] of [[a, b], [b, a]]) {
            for (const card of cards().cards) {
              if (cardMailName(card) !== bot) continue;
              const noteId = rows.byPath?.(`${card.folder}/mail/${other}.md`)?.noteId;
              const row = typeof noteId === "string" ? all(sql.exec(`${columns} WHERE note_id = ?`, noteId))[0] : undefined;
              if (row !== undefined) found.set(noteId, row);
            }
          }
        }
      }
    }
    return [...found.values()].filter((row) => of(row.note_id, row.chat) === chat);
  };

  /** The key of the chat between two positions, or null where they have none: a position with no number. */
  const between = (a, b) => numbered(seatOf(seats, a), seatOf(seats, b));

  return { of, notesOf, isBetweenTwo, between };
}

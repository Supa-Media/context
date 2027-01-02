/**
 * WHOSE BOT A CALL FROM TEX IS ABOUT (SUPA-367, `docs/decisions/app-and-console/bot-door.md`): the card, read fresh and
 * checked as the caller's own, in one place for every door that acts on it.
 *
 * Where a card is, is kept in this isolate for a while; what it says never is. A kept path is read again on every call
 * and must still sign with the same mail name and belong to the same person, or the card is looked up from the start. So
 * a renamed, moved, handed over or paused bot is seen on the next call, and the common read is one note, not a listing.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { engineLinesOf } from "../../../../packages/shared/src/texContract/engineChoice.cjs";
import { noteProperties } from "../lists/properties.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { areasRootOf, botCards, isBotProps, speakerOf, speakersOf } from "../tools/notes/botCards.js";
import { listingStore, runnerCard } from "./cards.js";
import { unlessOff } from "./botsOff.js";
import { botOfClient } from "./runClient.js";

const { botsHome } = areaRoutines;
const { botCardsOf, cardMailName, cardName, cardOwner } = botFolders;

export const BOT_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * The bot whose own run `session` is (`apps/convex/functions/lib/botRunGrants.ts`), or null: any other client, a helper
 * a bot started, or a group chat's grant.
 */
export function botOfRun(session) {
  if (session === null || typeof session !== "object" || session.helper || session.texChatId) return null;
  return botOfClient(session.actorClientId);
}

const HELD_MS = 10 * 60_000;
const HELD_MAX = 2_000;
/** Where a person's bot's card is: `<workspace>|<person>|<bot>` → `{path, home, until}`. A place, never a card's words. */
const places = new Map();

/** For tests: forget every kept place. */
export const forgetPlaces = () => places.clear();

function placeKey(store, bot) {
  const { workspaceId, userId } = store?.actor ?? {};
  return [workspaceId, userId].every((id) => typeof id === "string" && id !== "") ? `${workspaceId}|${userId}|${bot}` : null;
}

function keepPlace(key, place) {
  if (key === null) return;
  if (places.size >= HELD_MAX) places.delete(places.keys().next().value);
  places.set(key, { ...place, until: Date.now() + HELD_MS });
}

/** The note's text and id as `session` reads it, or null when it is not there for it; throws when it couldn't be read. */
export async function readNoteText(store, session, path, readNote = readNoteForGateway) {
  const read = await readNote(store, session.scope, path);
  if (read?.isError) {
    const said = (read.content ?? []).map((part) => part?.text ?? "").join(" ");
    if (/not found/i.test(said)) return null;
    throw new Error("note unread");
  }
  if (typeof read?.opened?.text !== "string") throw new Error("note unread");
  return { text: read.opened.text, noteId: typeof read.opened.noteId === "string" && read.opened.noteId !== "" ? read.opened.noteId : null };
}

/** The card at `path` as it is now, when it is still `bot`'s and one of `me` owns it; null otherwise. */
async function cardAt({ store, session, bot, path, home, me, readNote }) {
  const note = await readNoteText(store, session, path, readNote);
  if (note === null) return null;
  const props = { ...noteProperties(note.text) };
  const [card] = isBotProps(props) ? botCardsOf([{ path, props }], home) : [];
  if (card === undefined || cardMailName(card) !== bot) return null;
  const owner = cardOwner(card).toLowerCase();
  if (owner === "" || !me.includes(owner)) return null;
  return unlessOff(store, { path, props, name: cardName(card) || bot, owner, mine: true, home, botId: note.noteId });
}

/**
 * The store as the bot's person: itself, or, for a run's session that carries no handle of its person's (`gate.js`
 * `openForBot` meets the same), one that names the only owner whose bot signs as `bot`. Two owners name nobody.
 */
export async function asPerson(store, session, bot) {
  if (speakersOf(store).length > 0 || botOfRun(session) !== bot) return store;
  const owners = new Set((await botCards(listingStore(store), { name: bot })).filter((card) => cardMailName(card) === bot).map((card) => cardOwner(card).toLowerCase()));
  if (owners.size !== 1 || owners.has("")) return store;
  return Object.assign(Object.create(store), { actor: { ...store.actor, name: [...owners][0] } });
}

/**
 * `bot`'s card, the caller's own and read now: `{card, cached}` (`cached`: found without a listing), or `{why}`.
 * "unread" says it could not be told, so try again; somebody else's bot and one that isn't there are both
 * "no such bot".
 */
export async function ownBotCard(store, session, bot, { readNote = readNoteForGateway, findCard = runnerCard } = {}) {
  if (typeof bot !== "string" || !BOT_NAME.test(bot)) return { why: "no such bot" };
  try {
    const as = await asPerson(store, session, bot);
    const me = speakersOf(as);
    if (me.length === 0) return { why: "no such bot" };
    const key = placeKey(as, bot);
    const kept = key === null ? undefined : places.get(key);
    if (kept !== undefined && kept.until > Date.now()) {
      const card = await cardAt({ store: as, session, bot, path: kept.path, home: kept.home, me, readNote });
      if (card !== null) return { card, cached: true };
    }
    if (key !== null) places.delete(key);
    const found = await findCard(as, bot);
    if (found === null || found.mine !== true) return { why: "no such bot" };
    // The listing's facts can trail a save by a moment, so the card's own text has the last word.
    const card = await cardAt({ store: as, session, bot, path: found.path, home: found.home, me, readNote });
    if (card === null) return { why: "no such bot" };
    keepPlace(key, { path: card.path, home: card.home });
    return { card, cached: false };
  } catch {
    return { why: "unread" };
  }
}

/**
 * `ownBotCard`, for acting on a bot that runs on Tex: also its card says `system: tex` and it is not paused. `on: false`
 * is a caller's own switch, off for its person. `{card}`, or `{why: "off" | "unread" | "no such bot" | "not on tex" | "paused"}`.
 */
export async function texBotCard(store, session, bot, { on = true, ...options }) {
  if (on !== true) return { why: "off" };
  const found = await ownBotCard(store, session, bot, options);
  if (found.card === undefined) return found;
  if (engineLinesOf(found.card.props, "bot").system !== "tex") return { why: "not on tex" };
  return found.card.props.paused === "true" ? { why: "paused" } : found;
}

/**
 * The computer a card lets its bot's helpers run on: `any`, one computer's id, or null. A bot that itself runs on a
 * computer has its helpers there too. One on Tex with our own models has them where its card's `computer:` line says.
 */
export const helperComputerOf = (props) => (botRunner.runsOnComputer(props) ? botRunner.runSettings(props).computer : engineLinesOf(props, "bot").helperComputer);

/**
 * The card's lines as its box reads them (`gate.js`, for a helper): `harness: pi` names no tool a box runs, so the box
 * takes the tool a card without the line has, Claude Code, and then the card's own `fallbacks:`.
 */
export function boxPropsOf(props) {
  const { harness: _pi, ...lines } = props;
  return { ...lines, runs_on: "cloudflare" };
}

/** Whether `session` is a person's, in the personal workspace that is their own. */
export const inOwnPersonalWorkspace = (session) => session?.workspaceKind === "personal" && session?.role === "owner" && !session.texChatId && !session.helper;

/**
 * A person's own Tex, where a bot's card would be: `bots/<them>/tex/about.md`, whether or not such a note exists. Their
 * environments are found beside it as any bot's are, so a person with no bot can sign one in. Null outside their own
 * personal workspace, or with no handle.
 */
export async function personPlace(store, session) {
  const handle = speakerOf(store).toLowerCase().replace(/^@/, "");
  if (!inOwnPersonalWorkspace(session) || !BOT_NAME.test(handle)) return null;
  const home = botsHome(await areasRootOf(store));
  return { path: `${home}/${handle}/tex/about.md`, props: {}, name: "Tex", owner: `@${handle}`, mine: true, home };
}

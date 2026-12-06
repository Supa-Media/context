/**
 * Which bot a call's activity shows as, in the sidebar's "agents active" (Dev, 2026-11-27: "all grokbots still show
 * up as cursor even though they are registered bots"; then "it wont just be Seyi's Grok Bot doe, can it be something
 * like ... simply Pablo").
 *
 * A login bound as bots here (`tools/notes/botBind.js`, `mail/boundBot.js`) shows as one of them, by its short name
 * (`Pablo · Social Strategist` → `Pablo`). Some apps give all of a person's bots one connector, so one connection may
 * be several bots. In order: the bot its mailbox joined as, the bot whose folder the note is in, its only bot, then
 * the one bot whose card's `works_in` holds the note (the deepest area wins). Null when none of those says, and the
 * row shows its person ("@seyi") rather than guessing between bots, and never the app's name (Seyi, 2026-12-03). A
 * login bound as no bot shows as one of its own person's bots where its mailbox or the note's folder names one
 * (`ownBot`). The caret on a note a bot is writing names it by the
 * same rule (`writerActor`; Dev, 2026-11-27).
 */
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { botCards, speakersOf } from "../tools/notes/botCards.js";
import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import { botFor, boundBotsOf } from "../mail/boundBot.js";
import { factJobs, factProps } from "../tree/facts.js";
import { presenceActor } from "./presence.js";
import botHelpers from "../../../../packages/shared/src/botHelpers.cjs";

const { helperShownName, shortBotName } = botHelpers;

const { botCardPaths, botShortName, parseWorksIn } = areaRoutines;
const { cardByMailName, cardMailName, cardName, cardOwner, findBotCard, handleOf } = botFolders;

/** The joined name of `mailboxId`, when it is one of this connection's; null otherwise. */
async function mailboxName(store, mailboxId) {
  if (typeof mailboxId !== "string" || mailboxId === "" || typeof store?.mail?.get !== "function") return null;
  const mailbox = await store.mail.get(mailboxId).catch(() => null);
  return typeof mailbox?.name === "string" && mailbox.name !== "" ? mailbox.name : null;
}

/**
 * Each bound bot beside the areas its card's `works_in` names, lower-cased: everything `botWorkingIn` needs from the
 * tree, read once (the job roots, the bot cards, the cards' facts). Null when the facts could not be read.
 */
async function worksInOf(store, bots) {
  const jobs = await factJobs(store);
  const root = jobs?.jobs?.areas ?? "areas";
  // A bound bot is its mail name (`muse-shyoh`), whose card may be in an owner's folder (`bots/shyoh/muse/`).
  const cards = await botCards(store, { root }).catch(() => []);
  const paths = bots.map((each) => {
    const card = cardByMailName(cards, each.bot);
    return card === null ? botCardPaths(root, each.bot) : [card.path];
  });
  const facts = await factProps(store, paths.flat());
  if (facts === null) return null;
  return bots.map((each, at) => {
    const card = paths[at].map((one) => facts.get(one)?.props?.properties).find(Boolean);
    return { bot: each, areas: (parseWorksIn(card?.works_in) ?? []).map(({ area }) => area.toLowerCase()) };
  });
}

/** The one bot of `works` whose areas hold `path` most closely, or null (a tie is null). */
function deepestWorking(works, path) {
  if (works === null || typeof path !== "string" || path === "") return null;
  const lower = path.toLowerCase();
  let best = null;
  let depth = -1;
  let tied = false;
  for (const { bot, areas } of works) {
    for (const key of areas) {
      if (!lower.startsWith(`${key}/`)) continue;
      const deep = key.split("/").length;
      if (deep > depth) [best, depth, tied] = [bot, deep, false];
      else if (deep === depth && best !== bot) tied = true;
    }
  }
  return tied ? null : best;
}

/** The one bot of `bots` whose card's `works_in` holds `path` most closely, or null. */
async function botWorkingIn(store, bots, path, { cached = false } = {}) {
  if (typeof path !== "string" || path === "") return null;
  const works = cached ? await worksInHeld(store, bots) : await worksInOf(store, bots);
  return deepestWorking(works, path);
}

/**
 * What the identity hint (`unboundHint`) reads, kept per grant for `HINT_HELD_MS` in this isolate (2026-12-06: the
 * hint asked the object for the grant's bound bots, and often for every bot card's facts, in front of every fetch and
 * save with no mailbox, and fetch's median went from about 190 ms to 390 ms). Only the hint reads these copies: what a
 * call shows as in the activity log and on the caret, and who mail is signed as, still ask afresh. A bot bound or
 * unbound a moment ago changes the hint's words within a minute.
 */
const HINT_HELD_MS = 60_000;
const HINT_HELD_MAX = 5_000;
const heldBots = new Map();
const heldWorks = new Map();

/** The grant this store acts for, as a key, or null when it names none (then nothing is kept). */
function grantKey(store) {
  const workspace = store?.actor?.workspaceId;
  const grant = store?.actor?.grantId;
  return typeof workspace === "string" && workspace !== "" && typeof grant === "string" && grant !== "" ? `${workspace}:${grant}` : null;
}

/** `read()`, or its answer kept under `key` in `map` for `HINT_HELD_MS`. */
async function held(map, key, read) {
  if (key === null) return read();
  const now = Date.now();
  const kept = map.get(key);
  if (kept !== undefined && now - kept.at < HINT_HELD_MS) return kept.value;
  const value = await read();
  if (map.size >= HINT_HELD_MAX) map.clear();
  map.set(key, { value, at: now });
  return value;
}

/** The grant's bound bots, as `boundBotsOf` answers, kept a minute per grant for the hint. */
function boundBotsHeld(store) {
  return held(heldBots, grantKey(store), () => boundBotsOf(store).catch(() => []));
}

/** `worksInOf`, kept a minute per grant and bound-bot list for the hint. A failed read is not kept. */
async function worksInHeld(store, bots) {
  const grant = grantKey(store);
  const key = grant === null ? null : `${grant}:${bots.map((each) => each.bot).join(",")}`;
  const kept = await held(heldWorks, key, () => worksInOf(store, bots).catch(() => null));
  if (kept === null && key !== null) heldWorks.delete(key);
  return kept;
}

/** Whether `path` is inside a bots folder (`bots/<bot>/…`, `bots/<owner>/<bot>/…`, or the Areas folder's `bots/`). */
function inBotsFolder(path) {
  return typeof path === "string" && /(?:^|\/)bots\/[^/]+\//.test(path);
}

/**
 * The connection's own person's bot this unbound call is, or null (Seyi, 2026-12-03: a bot shows as its own name and
 * picture, never as "@seyi's Cursor"). A login nobody bound is still its person's, so it may show as one of *their*
 * bots, never anyone else's, and only where the call says so: the mailbox it joined under that bot's mail name, or a
 * note inside that bot's own folder (`bots/<owner>/<bot>/`). Anywhere else it is the person, not a guess between bots.
 */
async function ownBot(store, { path = null, named = null } = {}) {
  if ((typeof named !== "string" || named === "") && !inBotsFolder(path)) return null;
  const speakers = speakersOf(store);
  if (speakers.length === 0) return null;
  const mine = new Set(speakers.map((handle) => handleOf(handle)));
  const cards = (await botCards(store).catch(() => [])).filter((card) => mine.has(cardOwner(card)));
  if (cards.length === 0) return null;
  let card = null;
  if (typeof named === "string" && named !== "") card = cardByMailName(cards, named) ?? findBotCard(cards, named)?.card ?? null;
  if (card === null && typeof path === "string" && path !== "") {
    const lower = path.toLowerCase();
    const holding = cards.filter((each) => typeof each.folder === "string" && each.folder !== "" && lower.startsWith(`${each.folder.toLowerCase()}/`));
    card = holding.sort((a, b) => b.folder.length - a.folder.length)[0] ?? null;
  }
  if (card === null) return null;
  const bot = cardMailName(card);
  const full = String(cardName(card) ?? "").replace(/^[@\s]+/, "").trim();
  if (bot === "" || full === "") return null;
  return { bot, name: botShortName(full) ?? full, own: true };
}

/** A mail name the gateway itself decided a line was signed as (`as`), or null. */
function sentAs(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value) ? value : null;
}

/**
 * `{ bot, name }` this call shows as, `name` its short name; null where it shows as its person, marked unbound.
 *
 * `as` is the mail name a mail send, join, reply, close or leave was signed as (`tools/notes/mail.js`), handed over by
 * the gateway after the mail tool decided it, never read from the caller's arguments. It goes first: mail sent as a
 * joined bot is that bot's work in the activity log, the agents-active list, the note's caret and `activity.md`, never
 * the person whose grant carried it (Seyi, 2026-12-05: "@seyi revised areas/operations/Finance/mail/workhorse.md - sent
 * mail to finance" for a line signed "workhorse"). A name that is no bot of this connection's falls through to the rest.
 */
export async function activityBot(store, { path = null, mailbox = null, as = null } = {}, { held: fromHeld = false } = {}) {
  // A bot's helper shows as its bot, by the bot's own name and picture ("Grok Bot"), never as the app it runs in
  // ("Claude via Grok Bot"; Seyi, 2026-12-05). Its own mail and tool answers still say which helper it is.
  const helper = store?.actor?.helper;
  if (helper) {
    const full = String(helper.botName ?? "").replace(/^[@\s]+/, "").trim();
    const name = full === "" ? helperShownName(helper.name, helper.botName) : (shortBotName(full) ?? full);
    // Its own mail name stays the key, so it is still a row of its own beside its bot; the name finds the bot's picture.
    return { bot: helper.mail, name, helper: true };
  }
  const signed = sentAs(as);
  const bots = fromHeld ? await boundBotsHeld(store) : await boundBotsOf(store).catch(() => []);
  if (bots.length === 0) {
    if (signed !== null) {
      const own = await ownBot(store, { named: signed }).catch(() => null);
      if (own !== null) return own;
    }
    // Only a call that names a bot (its mailbox) or works in a bots folder can be one: every other save is its person,
    // and waits on nothing more.
    if (!(typeof mailbox === "string" && mailbox !== "") && !inBotsFolder(path)) return null;
    const joined = await mailboxName(store, mailbox).catch(() => null);
    return ownBot(store, { path, named: joined }).catch(() => null);
  }
  const signedBot = signed === null ? undefined : bots.find((each) => each.bot === signed);
  if (signedBot !== undefined) return { bot: signedBot.bot, name: botShortName(signedBot.name) ?? signedBot.name };
  const named = await mailboxName(store, mailbox).catch(() => null);
  let chosen = named !== null && bots.some((each) => each.bot === named) ? botFor(bots, { named }).bot : botFor(bots, { path }).bot;
  if (chosen === undefined) chosen = await botWorkingIn(store, bots, path, { cached: fromHeld }).catch(() => null);
  if (chosen === null || chosen === undefined) return null;
  return { bot: chosen.bot, name: botShortName(chosen.name) ?? chosen.name };
}

/**
 * Who a tool's write shows as on the note's live caret: `presenceActor`, named as its bot where `activityBot` finds
 * one. Never rejects; the caller hands the promise to the room's announcement, which awaits it behind the response.
 */
export async function writerActor(store, { path = null, mailbox = null, as = null } = {}) {
  const shown = await presenceActor(store?.actor);
  const bot = await activityBot(store, { path, mailbox, as }).catch(() => null);
  // No bot says it is one: still an agent, never its person. The caret says so (`unbound`), and the console draws
  // "@seyi (unbound)" with that mark (`faces/botIdentity.ts` `agentShown`).
  return bot === null ? { ...shown, unbound: true } : { ...shown, name: bot.name, bot: bot.bot };
}

/** Whether a grant's person keeps bots here, by `workspace:grant`, for `OWNS_BOTS_MS`: a yes or no, never a name. */
const ownsBotsSeen = new Map();
const OWNS_BOTS_MS = 10 * 60_000;
const OWNS_BOTS_MAX = 5_000;

/**
 * Whether this connection's person has a bot card here. Asked in front of an answer, so it is kept a few minutes per
 * grant: one listing of the tree per grant per isolate in that time, not one per call.
 */
async function ownsBots(store) {
  const key = `${store?.actor?.workspaceId ?? ""}:${store?.actor?.grantId ?? ""}`;
  const now = Date.now();
  const held = ownsBotsSeen.get(key);
  if (held !== undefined && now - held.at < OWNS_BOTS_MS) return held.owns;
  const speakers = new Set(speakersOf(store).map((handle) => handleOf(handle)));
  const owns = speakers.size > 0 && (await botCards(store).catch(() => [])).some((card) => speakers.has(cardOwner(card)));
  if (ownsBotsSeen.size >= OWNS_BOTS_MAX) ownsBotsSeen.clear();
  ownsBotsSeen.set(key, { owns, at: now });
  return owns;
}

/**
 * The line an answer carries when this call will show as its person, unbound, though the connection is a bot's or may
 * be one: bound as several bots with nothing in the call saying which, or bound as none by a person who keeps bots here.
 * Tells the agent how to be shown as itself. Null where the call shows as a bot, or the connection is plainly a
 * person's own client with no bots to be. Never changes a grant, never names a secret.
 */
export async function unboundHint(store, { path = null, mailbox = null } = {}) {
  if (store?.actor?.helper) return null;
  if (typeof mailbox === "string" && mailbox !== "") return null;
  // The copies kept a minute per grant: this runs in front of every agent read and save, so it asks nothing afresh.
  const bot = await activityBot(store, { path, mailbox }, { held: true }).catch(() => null);
  if (bot !== null) return null;
  const bots = await boundBotsHeld(store);
  const who = typeof store?.actor?.name === "string" && store.actor.name.trim() !== "" ? store.actor.name.trim() : "its person";
  if (bots.length > 1) {
    const list = bots.map((each) => `"${each.bot}"`).join(", ");
    return (
      `identity: this connection is bound as several bots (${list}) and this call named none, so the app shows it as ${who} (unbound). ` +
      "Pass your mailbox (or mail as) on every call, or have your owner bind this connection as one bot with manage area { bind_bot: \"<mail name>\" }"
    );
  }
  if (bots.length === 1) return null;
  if (!(await ownsBots(store))) return null;
  return (
    `identity: this connection is bound as no bot, so the app shows this call as ${who} (unbound). ` +
    "If you are one of their bots, pass the mailbox you joined as on every call, or have your owner bind this connection with manage area { bind_bot: \"<mail name>\" }"
  );
}

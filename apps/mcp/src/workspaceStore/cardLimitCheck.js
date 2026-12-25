/**
 * A bot's `daily_limit`, checked wherever its card is saved (SUPA-367): a bot never raises its own. The limit in dollars
 * is what stops a bot, so only its person moves it up. A bot may still lower it, and edit the rest of its card.
 *
 * What counts is what the limit would come to (`botRunner.cjs` `runSettings`), so taking away a line under the default,
 * or writing one that can't be read, is a raise too. A new card starts from the default. A card is the bot's own when
 * its folder or its mail name, before the save or after it, is one of the bots the writer is.
 *
 * The workspace object asks this in every save it runs (`collabReplace.js`, `createNote.js`), as it asks about a seat
 * (`seatCheck.js`), so no door onto the note skips it; `tools/notes/write.js` asks it too, for a save the object hands
 * back. Who is writing comes from the authenticated session (`store/workspaceRouting.js`), never from the request.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { withoutTextExtension } from "../../../../packages/shared/src/fileKinds.cjs";
import { botOfClient, helperOfClient } from "../botRunner/runClient.js";
import { isEncryptedNote } from "../encryption/format.js";
import { noteProperties } from "../lists/properties.js";
import { mailBots } from "./mailBots.js";

const { cardMailName, cardName, cardOwner, newBotMailName } = botFolders;

export const BOT_LIMIT_READ_ONLY = "BOT_LIMIT_READ_ONLY";

/** The bot whose run, or whose helper's, holds this client id, or null. */
export const botOfRunClient = (clientId) => botOfClient(clientId) ?? helperOfClient(clientId);

const propsOf = (text) => noteProperties(typeof text === "string" ? text : "");

/** The lines of a bot's card its own bot may not move: the limit up, and which system counts it or what it is called. */
const GUARDED = ["daily_limit", "system", "mail_name"];

/** Whether the save from `stored` (null for a new note) to `next` raises a daily limit. Most saves name none. */
export function raisesLimit(stored, next) {
  if (typeof next !== "string" || !(next.includes("daily_limit") || stored?.includes("daily_limit"))) return false;
  if (isEncryptedNote(next) || (typeof stored === "string" && isEncryptedNote(stored))) return false;
  return botRunner.runSettings(propsOf(next)).dailyLimit > botRunner.runSettings(propsOf(stored)).dailyLimit;
}

/**
 * Which guarded settings the save from `stored` (null for a new note) to `next` at `path` moves, by what they come to:
 * `daily_limit` raised; `system` (the box and Tex each keep a day's count) or `mail_name` (what makes the card the
 * bot's own) changed at all. A new note has no system or name of its own yet, so either line on it is a change.
 */
export function guardedChanges(path, stored, next) {
  if (typeof next !== "string" || !GUARDED.some((line) => next.includes(line) || stored?.includes(line))) return [];
  if (isEncryptedNote(next) || (typeof stored === "string" && isEncryptedNote(stored))) return [];
  const before = typeof stored === "string" ? propsOf(stored) : null;
  const after = propsOf(next);
  const slug = slugOf(path);
  const changed = [];
  if (raisesLimit(stored, next)) changed.push("daily_limit");
  if (before === null ? "system" in after : botRunner.runSettings(after).system !== botRunner.runSettings(before).system) changed.push("system");
  if (before === null ? "mail_name" in after : cardMailName({ slug, props: after }) !== cardMailName({ slug, props: before }) && !isSetupRename(path, slug, before, after)) changed.push("mail_name");
  return changed;
}

/**
 * The rename `setup_bot` writes when the folder's name is already another owner's bot's: a card with no `mail_name`
 * line gains `<name>-<owner>`. The folder's name still marks the card as the bot's (`namesOf`), so this frees nothing.
 */
function isSetupRename(path, slug, before, after) {
  if (before === null || "mail_name" in before) return false;
  const card = { slug, props: before, ownerFolder: /(?:^|\/)bots\/([^/]+)\/[^/]+\/about\.md$/i.exec(path)?.[1] };
  const name = cardName(card);
  // What a new bot of this name would be called were the plain name taken.
  const plain = newBotMailName([], name, "");
  const owned = newBotMailName([{ slug: plain }], name, cardOwner(card));
  return owned !== plain && cardMailName({ slug, props: after }) === owned;
}

/** The folder's name for a card (`bots/<owner>/<slug>/about.md`), or the note's own name for any other note. */
function slugOf(path) {
  const parts = String(path ?? "").split("/");
  const file = parts.pop() ?? "";
  return file.toLowerCase() === "about.md" ? (parts.pop() ?? "") : withoutTextExtension(file);
}

/** The names the card at `path` answers to: its folder's (or its own file's), and the mail name it had and would have. */
function namesOf(path, stored, next) {
  const slug = slugOf(path);
  return new Set([stored, next].flatMap((text) => [cardMailName({ slug }), cardMailName({ slug, props: propsOf(text) })]));
}

/** `{code, message}` when `bots`, the mail names of the bots writing, may not make this save; null when it may go. */
export function cardLimitRefused({ path, stored, next, bots }) {
  if (typeof path !== "string") return null;
  const changed = guardedChanges(path, stored, next);
  if (changed.length === 0) return null;
  const names = namesOf(path, stored, next);
  if (!bots.some((bot) => names.has(bot))) return null;
  const lines = changed.join(" and ");
  return {
    code: BOT_LIMIT_READ_ONLY,
    message: `refused: a bot can't raise its own daily_limit or change its own system or mail_name, and this save of ${path} would change ${lines}. Leave ${changed.length === 1 ? "that line" : "those lines"} as ${changed.length === 1 ? "it is" : "they are"}, then try again; only the bot's person changes them, in the app or on the card. Nothing was written.`,
  };
}

/** The same, inside the workspace object: `writer` is the call's `{grantId, run?}`, and its grant's bots are this object's own. */
export function cardLimitRefusedHere(store, { path, stored, next, writer }) {
  if (guardedChanges(path, stored, next).length === 0) return null;
  const bots = typeof writer?.run === "string" ? [writer.run] : [];
  if (typeof writer?.grantId === "string" && store.sql) bots.push(...(store.mailBots ??= mailBots(store.sql)).of(writer.grantId).map((each) => each.bot));
  return cardLimitRefused({ path, stored, next, bots });
}

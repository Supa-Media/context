/**
 * The people side of `write { action: "comment" }` (projects/doc-collaboration, part 1): who a comment mentions, who
 * follows a note, and an item answered by its holder. The items themselves are kept in the workspace object
 * (`workspaceStore/commentPings.js`); this asks it at the session's own clearance (`store/objectComments.js`).
 *
 * - `mention: ["kim", "@lee"]` beside `text`: each name is tagged in the comment's words (a mention is the words
 *   `@kim`, so a person reading the note sees who was asked, and an app comment and an agent's reach people alike).
 * - `mention: ["role:pos-3"]` asks a position (`workspaceStore/commentRoles.js`): whoever works it now, and after a
 *   handover whoever works it then.
 * - A mention of someone who may not open the note is refused before anything is written, naming them.
 * - `subscribe` / `unsubscribe` a whole note, `mute` / `unmute` one thread: no text, nothing written in the note.
 */

import commentTagsModule from "../../../../../packages/shared/src/commentTags.cjs";
import commentAsks from "../../../../../packages/shared/src/commentAsks.cjs";
import { fourMessagesOn } from "../../workspaceStore/mailRows/switch.js";
import { toolError, toolText } from "../results.js";
import { readerOf } from "../../store/objectComments.js";
import areaRoutines from "../../../../../packages/shared/src/areaRoutines.cjs";
import { boundBotsOf, botFor } from "../../mail/boundBot.js";

const { commentTags, commentRoles, MAX_TAGS } = commentTagsModule;
const { resolvedOnlyBy } = commentAsks;
const { botShortName } = areaRoutines;

export const FOLLOW_ACTIONS = new Set(["subscribe", "unsubscribe", "mute", "unmute"]);
const NAME = /^@?(?:role:(?=[a-z0-9-]*$))?[a-z0-9][a-z0-9_.-]{0,39}$/i;

/** Who this connection reads and follows as: its person, and the bot it is bound as for this path, if any. */
export async function commentReader(store, path = null) {
  return readerOf(store.actor, (await speakingBot(store, path))?.bot ?? null);
}

/** The bot this connection is bound as for `path`: `{bot, name}`, or null. */
async function speakingBot(store, path) {
  if (store.actor?.helper) return null;
  try {
    const speaking = botFor(await boundBotsOf(store), { path });
    return typeof speaking.bot?.bot === "string" ? { bot: speaking.bot.bot, name: typeof speaking.bot.name === "string" ? speaking.bot.name : speaking.bot.bot } : null;
  } catch {
    return null;
  }
}

/**
 * Who a delegate's reply is signed as (projects/doc-collaboration, part 1): `"<bot's name> for @person"` when this
 * connection is bound as a bot that holds an item in this thread for a person (`via`), so the margin and Agent Mail
 * read "Grok Bot for Seyi" (`apps/mobile/.../comments/mentions.ts` `delegateLabel`). Null otherwise: the reply is
 * signed as any other agent's. The person is the object's word for whom the item was routed, never an argument.
 */
export async function delegateAuthor(store, path, thread, sanitize) {
  if (typeof store.objectComments?.inbox !== "function" || typeof thread !== "string") return null;
  const bot = await speakingBot(store, path);
  if (bot === null) return null;
  try {
    const answer = await store.objectComments.inbox(readerOf(store.actor, bot.bot), "all");
    const held = answer?.items.find((item) => item.path === path && item.thread === thread && typeof item.via === "string" && /^@[a-z0-9][a-z0-9_.-]*$/i.test(item.via));
    if (held === undefined) return null;
    const full = String(bot.name).replace(/^[@\s]+/, "").trim();
    const name = full === "" ? "" : (botShortName(full) ?? full);
    return name === "" ? null : `${sanitize(name)} for ${held.via}`;
  } catch {
    return null;
  }
}

/**
 * The comment's words with every `mention` tagged in them: `{text}`, or `{error}` for a mention that is not a name.
 * A name already tagged in the words is not added twice.
 */
export function withMentions(text, mention) {
  if (mention === undefined || mention === null) return { text };
  const list = Array.isArray(mention) ? mention : [mention];
  if (list.length > MAX_TAGS) return { error: `comment.mention names at most ${MAX_TAGS} people, bots or positions; split them into replies` };
  const bad = list.find((name) => typeof name !== "string" || !NAME.test(name.trim()));
  if (bad !== undefined) return { error: `comment.mention takes @handles or bot names, or a position, like ["kim", "@grok-bot", "role:pos-3"]; ${JSON.stringify(bad)} is none of these` };
  const tagged = new Set([...commentTags(text), ...commentRoles(text)]);
  const missing = [...new Set(list.map((name) => name.trim().replace(/^@/, "").toLowerCase()))].filter((name) => !tagged.has(name));
  return { text: missing.length === 0 ? text : `${text}${text.endsWith(" ") || text === "" ? "" : " "}${missing.map((name) => `@${name}`).join(" ")}` };
}

/**
 * Refuses a comment that mentions someone who may not open the note at `path`, naming them; null when every name may.
 * Where the workspace's object can't be asked, nothing is refused here: no person is told there either, since the
 * object that would tell them judges the same way.
 */
export async function refusedMention(store, path, text) {
  const names = [...commentTags(text).filter((name) => name !== "tex"), ...commentRoles(text)];
  if (names.length === 0 || typeof store.objectComments?.check !== "function") return null;
  const answer = await store.objectComments.check(path, names);
  if (answer === null || answer.found !== true) return null;
  const people = (answer.names ?? []).filter((each) => each.kind === "person" && each.ok !== true);
  const positions = (answer.names ?? []).filter((each) => each.kind === "position" && each.ok !== true);
  if (people.length + positions.length === 0) return null;
  const refused = people.filter((each) => each.unknown !== true).map((each) => each.name);
  const unknown = people.filter((each) => each.unknown === true).map((each) => each.name);
  const said = [
    ...(refused.length > 0 ? [`${refused.join(", ")} can't open this note, so ${refused.length === 1 ? "isn't" : "aren't"} mentioned in it: share the note first (only an owner can), or leave the mention out`] : []),
    ...(unknown.length > 0 ? [`${unknown.join(", ")} ${unknown.length === 1 ? "isn't" : "aren't"} someone this workspace can confirm may open this note (not a member here, or not known by that name yet); check the handle, or leave the mention out`] : []),
    ...positions.map((each) => (each.off === true ? `${each.name}: comments can't ask a position in this workspace yet; mention its holder instead` : each.unknown === true ? `${each.name} isn't a position you can see here; manage project_authority { action: "chart" } lists them` : `whoever holds ${each.name} can't open this note, so it isn't asked here: share the note first (only an owner can), or leave the mention out`)),
  ];
  return toolError(`not written: ${said.join("; ")}.`);
}

/**
 * Why `author` may not resolve `thread`, or null (SUPA-493): resolving accepts the answer, so it is for whoever asked,
 * and a bot never puts away what a person began. Anyone may once whoever asked can no longer open the note.
 */
export async function refusedResolve(store, path, thread, author) {
  if (!fourMessagesOn(store.env) || thread === undefined) return null;
  const whose = resolvedOnlyBy(thread, author);
  if (whose === null) return null;
  const known = await Promise.resolve(store.objectComments?.check?.(path, [whose.replace(/^@/, "")])).catch(() => null);
  if (known?.found === true && known.names?.[0]?.ok === false) return null;
  return toolError(`refused: ${whose} wrote what this thread waits on, so only they resolve it. Reply in it with your answer instead: it reaches them, and stays with them until they accept it or ask again.`);
}

/** Subscribe, Unsubscribe, Mute or Unmute: asked of the object for this connection's person, or its bound bot. */
export async function followComments(store, path, request) {
  if ((request.action === "mute" || request.action === "unmute") && typeof request.thread !== "string") {
    return toolError(`comment.thread is required to ${request.action}; read the note with fetch, which lists each thread's id, and pass one`);
  }
  if (typeof store.objectComments?.follow !== "function") return toolError("comment follows aren't available in this workspace yet");
  const reader = await commentReader(store, path);
  const mode = request.action === "unmute" ? "clear" : request.action;
  const answer = await store.objectComments.follow(reader, path, mode, request.action === "mute" || request.action === "unmute" ? request.thread : "");
  if (answer === null) return toolError("comment follows aren't available in this workspace yet");
  if (answer.found !== true) return toolError("not found");
  if (answer.ok !== true) return toolError(`could not ${request.action}: this connection has no person or bot to follow as, or the thread id is not one`);
  const done = {
    subscribe: `subscribed to ${path}: every new thread there is a comment for you`,
    unsubscribe: `unsubscribed from ${path}: only a direct mention there reaches you now`,
    mute: `muted thread ${request.thread} on ${path}: only a direct mention there reaches you now`,
    unmute: `unmuted thread ${request.thread} on ${path}`,
  }[request.action];
  return toolText(`comment: ${done}`);
}

/**
 * A reply or resolve answers what waited for this connection's person (or bot) in that thread. Never fails the comment.
 * `signed`: who the comment was signed as. Only one signed as the person carries their account, which is what answers
 * for a position they hold (`workspaceStore/commentRoles.js`): a bot's reply is never its person's.
 */
export async function answeredComment(store, path, thread, { signed = null } = {}) {
  if (typeof store.objectComments?.answer !== "function") return;
  try {
    const { userId, ...reader } = await commentReader(store, path);
    const person = typeof signed === "string" && signed.startsWith("@");
    await store.objectComments.answer({ ...reader, ...(person && userId !== undefined ? { userId } : {}) }, path, thread);
  } catch {
    // The item stays unread; the person's next reply or a resolve answers it.
  }
}

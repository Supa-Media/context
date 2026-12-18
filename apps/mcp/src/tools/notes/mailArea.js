/**
 * A `write mail` call that names an area's old mail note (`<area>/mail/<name>.md`; `mail/areaMail.js`). Areas take no
 * mail (Dev2, 2026-12-16: "people shouldnt be mailing to an area anymore, just to project mail, direct mail or a
 * group"), so the line goes where it would be written today, or is refused with where to write instead:
 *
 * - a reply in a thread the note still holds stays there (its thread is moved, with the rest, by
 *   `mail_archive { areas: true }`), and a join on a note that still holds mail is let through so it can be answered;
 * - a reply in a thread that moved goes to the note it moved to, named by the note's pointer;
 * - a new line `to: "role:<position>"` goes to that position's conversation (`inbox/mail/direct`, `mailPosition.js`), and
 *   one `to` a bot to the pair note between the sender and that bot (`mailBotPair.js`);
 * - a routine's answer (`standing: true`) goes to its routine's own note, found by its topic among the area's routines;
 * - anything else is refused, with the ways to write instead.
 *
 * A memo (`read_only: true`, `mail/memo.js`) is an area's announcement that only its owner posts in, not mail to the
 * area, and is left as it is.
 *
 * Mail to a project (`to: "project:<id>"`) was taken before this (`mailProject.js`).
 */
import mail from "../../../../../packages/shared/src/mail.cjs";
import memoMail from "../../../../../packages/shared/src/memoMail.cjs";
import fileKinds from "../../../../../packages/shared/src/fileKinds.cjs";
import { AREA_MAIL_HINT, areaOfAreaMail, movedTo, threadIdsIn } from "../../mail/areaMail.js";
import { groupSlug } from "../../mail/botGroups.js";
import { normalizePath } from "../../notes/paths.js";
import { boundBotsOf } from "../../mail/boundBot.js";
import { treeKeys } from "../mailBotPairs.js";
import { toolReadNote } from "./read.js";
import { toolError, toolText } from "../results.js";
import { activityHintOf, withActivityHint } from "../../live/activityHint.js";

const { mailName, parseMail } = mail;
const { isNotePath } = fileKinds;

const textOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

async function noteText(store, scope, rules, overrides, path) {
  const read = await toolReadNote(store, scope, rules, overrides, path);
  if (read?.isError) return null;
  return typeof read.opened?.text === "string" ? read.opened.text : textOf(read);
}

/** The area's routine note whose name or title is `topic`, or null (none, or more than one). */
async function routineFor(store, area, topic) {
  const want = groupSlug(topic);
  if (want === null) return null;
  const keys = await Promise.resolve().then(() => treeKeys(store)).catch(() => null);
  if (!Array.isArray(keys)) return null;
  const found = keys.filter((key) => key.startsWith(`${area}/routines/`) && isNotePath(key) && groupSlug(key.slice(key.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "")) === want);
  return found.length === 1 ? found[0] : null;
}

const refused = (area, why) => toolError(`refused: ${why} Areas take no mail any more, so nothing was written in ${area}'s mail. ${AREA_MAIL_HINT}`);

/**
 * `write mail` on an area's mail note: `send(args)` for the line where it now goes (the whole `write mail` path again,
 * with the new path), a refusal, or null to leave the call as it is.
 */
export async function sendAreaMail(store, scope, rules, overrides, args, send) {
  const path = typeof args?.path === "string" ? (normalizePath(args.path) ?? args.path) : null;
  const area = areaOfAreaMail(path);
  const request = args?.mail;
  if (area === null || !request || typeof request !== "object" || Array.isArray(request)) return null;
  // Closing, leaving, feedback and memos change no conversation's place: they act on the note as it is.
  if (request.close !== undefined || request.leave !== undefined || request.read_only !== undefined || request.kudos !== undefined || request.critique !== undefined) return null;
  const text = await noteText(store, scope, rules, overrides, path);
  // A memo (`read_only: true`) is an area's announcement, posted by its owner, not mail to the area: it stays as it is.
  if (text !== null && memoMail.isReadOnly(text)) return null;
  const events = text === null ? [] : parseMail(text).events;
  if (request.join !== undefined) return events.length > 0 ? null : refused(area, "this note holds no mail to answer.");
  const replyTo = typeof request.reply_to === "string" && request.reply_to.trim() !== "" ? request.reply_to.trim() : null;
  if (replyTo !== null) {
    if (text !== null && threadIdsIn(text).has(replyTo)) return null;
    for (const target of movedTo(text)) {
      const there = await noteText(store, scope, rules, overrides, target);
      if (there !== null && threadIdsIn(there).has(replyTo)) return said(await send({ ...withoutMailbox(args), path: target }), `mail: thread ${replyTo} moved to ${target}; your answer went there`);
    }
    return refused(area, `thread ${replyTo} is not in ${path}, nor in a note it moved to.`);
  }
  if (request.standing === true) {
    const routine = typeof request.topic === "string" ? await routineFor(store, area, request.topic) : null;
    if (routine === null) return refused(area, `a routine's answer goes in its routine's own note, and no single routine in ${area}/routines/ is named "${request.topic}". Answer with path: "<the routine note>".`);
    return said(await send({ ...withoutMailbox(args), path: routine }), `mail: a routine's answer goes in its own note now; this one went to ${routine}`);
  }
  const to = typeof request.to === "string" ? request.to.trim() : "";
  const toBot = !to.startsWith("role:") && to !== "" && mailName(to) && mailName(to) !== "everyone";
  // Bot pairs are a bound bot's: a person (or a helper) writes to a bot in that bot's own mail folder.
  if (toBot && (store.actor?.helper || (await boundBotsOf(store)).length === 0)) {
    return refused(area, `a person writes to a bot in the bot's own mail folder (bots/<owner>/<bot>/mail/<your name>.md), and a position by role.`);
  }
  if (to.startsWith("role:") || toBot) {
    return said(await send({ ...withoutMailbox(args), path: "inbox/mail/direct" }), `mail: areas take no mail any more; this line went to ${to.startsWith("role:") ? "that position" : "that bot"} in inbox/mail/direct`);
  }
  return refused(area, "a line to an area names no position, bot or project to go to.");
}

function withoutMailbox(args) {
  const { mailbox: _mailbox, ...rest } = args;
  return rest;
}

function said(result, line) {
  if (!result || result.isError || typeof result.content?.[0]?.text !== "string") return result;
  return withActivityHint(toolText(`${result.content[0].text}\n${line}`), activityHintOf(result));
}

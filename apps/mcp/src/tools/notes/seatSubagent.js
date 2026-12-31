/**
 * What a seat's subagent is started and answers with, shared by the two actions that use one: `seat_check` (a project's
 * step is checked, `packages/projects/seatCheck.js`) and `ask_lead` (a stuck bot's question is answered, `askLead.js`).
 *
 * The seat is a position's folder. Its subagent holds a one-time ticket, and answers in the project's own mail as
 * `<seat>-subagent`, in a closed thread that nobody owes an answer, seen by no more people than the project is.
 */

import comments from "../../../../../packages/shared/src/comments.cjs";
import mail from "../../../../../packages/shared/src/mail.cjs";
import projectMail from "../../../../../packages/shared/src/projectMail.cjs";
import { activityBot } from "../../live/activityBot.js";
import { effectiveVisibility } from "../../privacy/engine.js";
import { parseRead } from "./comment.js";
import { makeMailNote } from "./mailNoteMade.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";

const { appendMail, mailName, parseMail } = mail;

const SEAT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const POSITIONS = "organization/positions";
/** How often a save that met somebody else's is tried. */
export const TRIES = 3;

export const text = (value) => (typeof value === "string" ? value.trim() : "");
export const oneLine = (value) => text(value).replace(/\s+/g, " ");
export const textOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");
export const isConflict = (result) => result?.isError === true && /conflict|etag/i.test(textOf(result));

export const newTicket = () => [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** What is kept of an open ticket: its hash with what it was given for, so neither can change under it. */
export async function hashOf(...words) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(words.map((word) => word ?? "").join("\n")));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Whether a note at `path` is seen by more people than one at `than`: anything but the same, or its owners alone. */
export function wider([, , rules, overrides], path, than) {
  const [tier, limit] = [path, than].map((each) => effectiveVisibility(each, rules, overrides));
  return limit !== "team" && tier !== limit && tier !== "private";
}

/**
 * The seat's position: `{slug, title}`, or `{error}`. "devops-lead" → "DevOps Lead", its title in its own note; its
 * folder's name where that note is seen by fewer people than one of the notes the title is written `into`.
 */
export async function seatOf(access, seat, ...into) {
  const path = `${POSITIONS}/${seat}/about.md`;
  const about = SEAT.test(seat) ? await toolReadNote(...access, path) : null;
  if (about?.isError && !/not found/i.test(textOf(about))) return { error: `${path} could not be read: ${textOf(about)}` };
  if (about === null || about.isError) return { error: `it names seat "${seat}", and there is no ${POSITIONS}/<seat>/about.md for it here. Name a position's folder as the seat.` };
  const title = into.some((note) => wider(access, note, path)) ? "" : oneLine(/^title:\s*(.+)$/m.exec(textOf(about))?.[1] ?? "").replace(/^["']|["']$/g, "");
  return { slug: seat, title: title || seat.replace(/-/g, " ") };
}

/**
 * Who is starting this: the bot this login is (a bot's helper is its bot), else its person. `{name, to}`, `to`
 * being null for a person, whose answer goes to everyone in the project's mail and names them. Kept in the row, so the answer goes to them whoever's login sends it.
 */
export async function runnerOf(store, path, mailbox) {
  const helper = store?.actor?.helper;
  if (helper) return { name: oneLine(helper.botName) || helper.bot, to: mailName(helper.bot) };
  const bot = await activityBot(store, { path, mailbox });
  const name = oneLine(bot?.name ?? store?.actor?.name) || "somebody";
  return { name, to: bot === null ? null : mailName(bot.bot) };
}

/** The workspace, for a call another client is told to make: one that names none goes to that client's own. */
export const inWorkspace = (store) => (store?.actor?.workspaceSlug ? { context: `@${store.actor.workspaceSlug}` } : {});

/**
 * Who may see a note this writes about a project, at `target`: `{visibility}` for one made now, or `{error}` where it would
 * reach more people than the project (`path`, one of its notes, and its about.md) does.
 */
export function tierUnder(access, target, { folder, path }) {
  const narrow = [path, `${folder}/about.md`].find((each) => wider(access, target, each));
  if (narrow === undefined) return {};
  // One not made yet takes its folder's tier unless it is told otherwise. For owners only, it is made so.
  if (effectiveVisibility(narrow, access[2], access[3]) === "private") return { visibility: "private", mustMake: true };
  return { error: `${target} would be seen by more people than ${narrow}, so nothing about it can be written there. Give it the same access, then try again.` };
}

export const mailTier = (access, project) => tierUnder(access, projectMail.projectMailPath(project.folder), project);

/** The line a run was mailed as, or undefined. */
export const lineOf = (body, from, run) => parseMail(body).events.find((event) => isRun(event, from, run));
/** Whether `from` answered in the same topic after `line`: a newer answer of the same thing. */
export function answeredSince(body, from, line) {
  const topic = (event) => /^\[topic:[^\]]*\]/.exec(String(event.text ?? ""))?.[0];
  const { events } = parseMail(body);
  const at = events.findIndex((event) => event.from === from && event.text === line.text);
  return events.slice(at + 1).some((event) => event.from === from && topic(event) !== undefined && topic(event) === topic(line));
}
/** Whether a line answers `run`: its mark is the line's own end, so the words of one answer can't stand for another. */
const isRun = (event, from, run) => event.from === from && String(event.text ?? "").trimEnd().endsWith(run);
export const senderOf = (seat) => mailName(`${seat.slug.slice(0, 15)}-subagent`);

/**
 * Lines in the project's own mail, seen by no more people than the project is. `build(events, at)` is given the mail as it
 * stands and answers the lines to add, or `{there}` when there is nothing left to say; it is asked again when somebody
 * else wrote in between. → `{there}` (null when lines were added) or `{error}`.
 */
export async function postInProject(access, { folder, path: narrow }, build, summary, now, details) {
  const path = projectMail.projectMailPath(folder);
  const tier = mailTier(access, { folder, path: narrow });
  if (tier.error) return { error: tier.error };
  const made = await makeMailNote(...access, path, { visibility: tier.visibility });
  if (made === "there" && tier.mustMake) return { error: `${path} is seen by more people than the project. Make it private, then try again` };
  if (made !== "made" && made !== "there") return { error: made === "not_mail" ? `${folder} has no about.md` : made };
  let failed = "the note kept changing";
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const read = await toolReadNote(...access, path);
    if (read?.isError) return { error: textOf(read) };
    const { fields: { etag }, body } = parseRead(read) ?? { fields: {}, body: "" };
    const start = Date.parse(now());
    const at = (index) => new Date(start + index).toISOString();
    const lines = build(parseMail(body).events, at);
    if (!Array.isArray(lines)) return lines;
    let next = body;
    for (const [index, line] of lines.entries()) {
      const outcome = appendMail(next, { app: "Context", at: at(index), ...line });
      if (outcome.error) return { error: outcome.error };
      next = comments.applyChanges(next, outcome.changes);
    }
    const saved = await toolWriteNote(...access, { path, content: next, ...(etag ? { expected_etag: etag } : {}), summary }, { mailOwn: true, ...(details ? { record: { details } } : {}) });
    if (!saved?.isError) return { there: null };
    failed = textOf(saved);
    if (!isConflict(saved)) break;
  }
  return { error: failed };
}

/** The line that closes the thread `thread` opened, so nobody in it owes anything. */
export const closing = (from, thread) => ({ from, to: "everyone", mailKind: "close", replyTo: thread, text: "No answer needed." });

/**
 * `line` as one closed thread in the project's mail, from the seat's subagent to whoever ran it: it asks nothing, so
 * nobody owes an answer. `{there}` is the line this `run` had already posted, or null when it was posted now; or `{error}`.
 */
export function postFromSeat(access, { folder, path, seat }, { to, line, run, summary, details }, now) {
  const from = senderOf(seat);
  const build = (events, at) => {
    const there = events.find((event) => isRun(event, from, run));
    return there ? { there } : [{ from, to: to ?? "everyone", text: line }, closing(from, at(0))];
  };
  return postInProject(access, { folder, path }, build, summary, now, details);
}

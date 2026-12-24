/**
 * `orient { for: "<bot>", check: true }`: a bot's cheap check-in (decided by the owner, 2026-11-27: "the MCP can just
 * return whether it has anything new in its inbox or not, that way the loops don't burn a lot of tokens, and only when
 * it has something new does it give the agent the mail and give it options to view the mail").
 *
 * The workspace object records the check and hands back what waits for the bot in notes this connection may read
 * (`workspaceStore/botInbox.js`, `store/objectBots.js` `check`). The answer is one line when nothing is new, and
 * otherwise one line per note: who and when, or the routine's name, and its path. Never a message's words: the bot
 * opens what it wants with fetch, or a whole area with `orient { area }`. The one exception is a comment that tagged
 * the bot (`workspaceStore/commentTags.js`): its words come with it, read from a note this connection may read, since
 * a tag is short and asked of this bot by name.
 *
 * Its first check-in, and the first after `FULL_AFTER_MS` without one, is answered with the full holder answer
 * instead: how Context works and every area it holds, once a working session (Dev, 2026-11-27: "the full orient does
 * have important things for the bot to know ... so at what point will it call the full orient?").
 */

import { withoutTextExtension } from "../../../../packages/shared/src/fileKinds.cjs";
import { toolError, toolText } from "../tools/results.js";
import { boundBotsForCheck, boundBotsOf } from "../mail/boundBot.js";
import { CHECK_ANSWER_LINE, CLOSE_CALL } from "./botMailRules.js";
import { easternLabel } from "../workspaceStore/askDue.js";
import { threadsMovedLines } from "./mailThreads.js";
import { taskItem, workList, workTasks } from "./workList.js";
import { settleComment } from "./settleComment.js";
import { sweepLifecycles } from "./lifecycleSweep.js";
import { phase } from "../mcp/phase.js";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { botCards, lookUpBot, speakersOf } from "../tools/notes/botCards.js";
import { orgCheckIn } from "./orgGuide.js";
import { forPeopleLines, unansweredLines } from "./forPeople.js";

const { mailJoinName } = areaBots;
const { answersTo, cardMailName, cardOwner } = botFolders;

/** A gap this long between check-ins starts a new working session, answered in full. */
export const FULL_AFTER_MS = 6 * 60 * 60 * 1000;

const when = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z") : null);
const quoted = (value) => JSON.stringify(value);
const routineName = (path) => withoutTextExtension(String(path).split("/").pop());

/**
 * A sender's ask handed on to another bot, as a line: which note and thread, from whom to whom, and why (`botHandover.js`).
 * Paths, names and the reason only.
 */
function handoverLine(notice) {
  const thread = typeof notice.thread === "string" && notice.thread !== "" ? ` (thread ${notice.thread})` : "";
  const why = notice.why === "replaced" ? `${notice.from} was replaced in its seat` : `${notice.from} is offline past its checks`;
  return `- your ask in ${notice.note}${thread} passed from ${notice.from} to ${notice.to}: ${why}`;
}

/** The handovers a check-in told this bot of, as lines, or none. */
const handoverLines = (answer) => (Array.isArray(answer?.handovers) ? answer.handovers : []).filter((notice) => notice && typeof notice.note === "string").map(handoverLine);

/**
 * The full orient with the handover lines the check-in behind it read. Reading a notice marks it told
 * (`botHandover.js` `noticesFor`), so an answer that leaves it out loses it for good.
 */
export const withHandovers = (result, lines) => withLine(result, lines.length > 0 ? ["Asks of yours handed to another bot:", ...lines].join("\n") : null);

/** One item as a line: paths, names and times only, whatever else the item carries. */
function itemLine(item, now = Date.now()) {
  const [first, ...rest] = baseItemLine(item, now).split("\n");
  // An ask this bot was handed, with why, and where to read its history first (`botHandover.js`).
  const handed = typeof item.handedFrom === "string" && item.handedFrom !== ""
    ? ` (handed over from ${item.handedFrom}, ${item.handedWhy === "replaced" ? "replaced in its seat" : "offline past its checks"}; read the thread's history first: fetch { id: ${quoted(item.note)}, args: { mail: true } })`
    : "";
  return [`${first}${handed}`, ...rest].join("\n");
}

function baseItemLine(item, now = Date.now()) {
  if (item.kind === "comment") return commentLine(item, now);
  if (item.kind === "doc" && typeof item.relay === "string") return `- ${item.relay}`;
  if (item.kind === "doc" && item.lifecycle) return lifecycleLine(item, now);
  if (item.kind === "doc") return docLine(item, now);
  if (item.kind === "routine") return `- routine ${routineName(item.note)}${typeof item.area === "string" && item.area !== "" ? ` in ${item.area}` : ""}: ${item.note}`;
  const sender = typeof item.from === "string" && item.from !== "" ? ` from ${item.from}` : "";
  const at = when(item.at);
  const area = typeof item.area === "string" && item.area !== "" ? ` in ${item.area}` : "";
  // Where a v2 ask stands, and its due time (`workspaceStore/askStates.js`, agent mail v2 change 4).
  const state = typeof item.state === "string" && item.state !== "seen" && item.state !== "sent" ? `, ${item.state}` : "";
  // The queue's own due time (an ask from a doc) where it has one, else the one read from the ask's words.
  const dueAt = typeof item.due === "number" && Number.isFinite(item.due) ? item.due : item.dueAt;
  const due = typeof dueAt === "number" && Number.isFinite(dueAt) ? `, due ${easternLabel(dueAt)}` : "";
  // Only a reply in an ask's own thread clears it (agent mail v2 change 2), so the line names the thread to answer in.
  // A position's ask carries its reference (SUPA-234): answering by it settles that ask, wherever its thread is.
  const thread = typeof item.ref === "string" && item.ref !== "" ? `, reply_to ${item.ref}` : typeof item.thread === "string" && item.thread !== "" ? `, reply_to ${item.thread}` : "";
  const legacy = item.legacy === true ? " (legacy)" : "";
  const label = item.position ? "mail for position " + item.position : item.kind === "board" ? "board mention (FYI, nothing owed)" : item.group === true ? "message to your group (read it, answer if it is for you)" : item.ask === true ? "ask (answer or close it)" : "mail";
  return `- ${label}${sender}${at ? `, ${at}` : ""}${area}${state}${due}: ${item.note}${thread}${legacy}`;
}

/**
 * An ask this bot holds for another (`askStates.js` `heldBy`): escalated to it as its principal's delegate, or on the
 * dead-letter list it owns. Paths, names and times only, from notes this connection may read.
 */
function heldLine(item) {
  const thread = typeof item.thread === "string" && item.thread !== "" ? ` (thread ${item.thread})` : "";
  const sender = typeof item.from === "string" && item.from !== "" ? ` from ${item.from}` : "";
  const at = when(item.at);
  if (item.kind === "dead_letter" && item.reason === "not_member") {
    // Not "never saw": the bot could not see it, as it is not a member of the note's mail (Hermes t_yrxi, 2026-12-09).
    return `- dead letter: recipient not a member of ${item.note}: your ask to ${item.bot}${at ? `, ${at}` : ""}${thread}. Send it in ${item.bot}'s own mail or have it join this note's mail, then close it here`;
  }
  if (item.kind === "dead_letter") {
    const why = item.reason === "dropped" ? "dropped from its queue unanswered" : "still unseen after escalating";
    return `- dead letter: ${item.bot} never saw an ask${sender}${at ? `, ${at}` : ""} (${why}): ${item.note}${thread}`;
  }
  const what = item.overdue === true ? "hasn't answered an ask past its due time" : "hasn't seen an ask";
  return `- escalated to you: ${item.bot} ${what}${sender}${at ? `, ${at}` : ""}: ${item.note}${thread}`;
}

/** An ask this bot sent that needs its eye (`askStates.js` `sentBy`): escalated (unseen, or past due), dead-lettered, or overdue. */
function sentLine(item) {
  const thread = typeof item.thread === "string" && item.thread !== "" ? ` (thread ${item.thread})` : "";
  const where = item.dead === true && item.reason === "not_member" ? `recipient not a member of ${item.note}` : item.dead === true ? "on its owner's dead-letter list" : typeof item.escalatedTo === "string" ? `${item.state === "sent" ? "unseen" : `${item.state}, past due`}, escalated to ${item.escalatedTo}` : item.state;
  const overdue = item.overdue === true && typeof item.dueAt === "number" ? `, overdue since ${easternLabel(item.dueAt)}` : "";
  return `- your ask to ${item.bot}: ${where}${overdue}: ${item.note}${thread}`;
}

/** The held and sent sections of a check-in, or nothing. */
function askStateLines(answer) {
  const held = Array.isArray(answer?.held) ? answer.held.filter((item) => item && typeof item.note === "string") : [];
  const sent = Array.isArray(answer?.sent) ? answer.sent.filter((item) => item && typeof item.note === "string") : [];
  return [
    ...(held.length > 0 ? [`Held for others (${held.length}): reach the bot or answer in the thread, then close it here with ${CLOSE_CALL}. Marking it done is never a person's approval: only their own words are.`, ...held.map(heldLine)] : []),
    ...(sent.length > 0 ? [`Your asks needing a look (${sent.length}):`, ...sent.map(sentLine)] : []),
  ];
}

/** A due time as people read it here, in Eastern time (the doc keeps due times in ET), and whether it has passed. */
export function dueWords(due, now = Date.now()) {
  if (typeof due !== "number" || !Number.isFinite(due)) return "";
  const shown = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(due)).replace(/,/g, "");
  return `, due ${shown} ET${due < now ? " OVERDUE" : ""}`;
}

/**
 * An ask written in a note (agent mail v2 change 6, `workspaceStore/docAsks.js`): a line or comment that tagged the bot
 * with a time. Its words are the note's, so only the path, the thread and the due time come here; the bot opens it.
 */
function docLine(item, now) {
  const thread = typeof item.thread === "string" && item.thread !== "" ? item.thread : null;
  const where = thread === null ? "a line in the note" : `comment thread ${thread}`;
  const how = thread === null ? "tick or remove the line when it is done, or close it" : "reply in that thread, or resolve it";
  return `- ask from a doc (${where})${dueWords(item.due, now)}: ${item.note}
  ${how}`;
}

/**
 * The unfinished projects this bot owns or builds (`workspaceStore/ownedProjects.js`), shown in every check-in, with mail
 * or without (Seyi, 2026-12-09, t_pqsp), so owned work never waits on somebody writing about it. Paths, statuses,
 * priorities, a step's name and due times only.
 */
/**
 * The bot's own last 24 hours of obligations, one line (`workspaceStore/obligationLog.js`, SUPA-255): opened,
 * fulfilled, still open and any stall flags. Null when the object did not send it (the flag off, an older object).
 */
export function fulfillmentLine(answer) {
  const f = answer?.fulfillment;
  if (!f || typeof f !== "object") return null;
  const n = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
  const flags = Array.isArray(f.flags) ? f.flags.filter((flag) => typeof flag === "string" && /^[a-z]{1,20}$/.test(flag)) : [];
  return `Your last 24h: ${n(f.fulfilled)} obligations fulfilled, ${n(f.opened)} opened, ${n(f.open)} still open${flags.length ? `; flags: ${flags.join(", ")}` : ""}.`;
}

export function ownedLines(answer, now = Date.now()) {
  const line = fulfillmentLine(answer);
  return [...(line ? [line] : []), ...projectLines(answer, now)];
}

function projectLines(answer, now) {
  const projects = Array.isArray(answer?.projects) ? answer.projects.filter((each) => each && typeof each.path === "string") : [];
  if (projects.length === 0) return [];
  const short = (words, max = 60) => (words.length > max ? `${words.slice(0, max - 1).trimEnd()}…` : words);
  return [
    `Your unfinished projects (${projects.length}), soonest due first: move each one and keep its status, next and percent current in its note.`,
    ...projects.map((each) => {
      const status = typeof each.status === "string" && each.status !== "" ? short(each.status, 30) : "no status";
      const priority = typeof each.priority === "string" && each.priority !== "" ? `, ${short(each.priority, 10)}` : "";
      const role = typeof each.role === "string" && each.role !== "" ? `, ${each.role}` : "";
      const step = typeof each.step === "string" && each.step !== "" ? ` (${quoted(short(each.step))})` : "";
      const due = typeof each.due === "number" && Number.isFinite(each.due) ? `${dueWords(each.due, now)}${step}` : ", no due date";
      return `- ${each.path}: ${status}${priority}${role}${due}`;
    }),
  ];
}

/** How long since `since`, as "3h" or "2d 4h". */
export function waitedWords(since, now = Date.now()) {
  if (typeof since !== "number" || !Number.isFinite(since) || since > now) return "just now";
  const hours = Math.floor((now - since) / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor((now - since) / 60000))}m`;
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d${hours % 24 ? ` ${hours % 24}h` : ""}`;
}

/**
 * A lifecycle step that waits on this bot (`workspaceStore/lifecycleAsks.js`): the project, the step, the role (owner,
 * approve), for whom when it is a person's, how long it has waited, its due time and the sheet. It stays until the sheet
 * says the step moved: closing or replying never clears it.
 */
function lifecycleLine(item, now) {
  const { project, stepName, step, roles = [], via = [], since } = item.lifecycle;
  const role = roles.map((each) => (each === "approve" ? "approve" : each === "waiting" ? "waiting on you" : "owner")).join(" and ");
  const forWhom = via.length > 0 ? ` for ${via.join(" and ")} (you are their executive assistant)` : "";
  const how = roles.includes("waiting")
    ? "the step's owner is blocked on you: do what it needs, then clear waiting_on in the sheet so it returns to the owner"
    : roles.includes("owner")
    ? "do the step, then set its state to done (by, at, link) in the sheet"
    : via.length > 0
      ? `ask ${via.join(" and ")}; only with their own words, add their name to its approved column`
      : "approve by adding your name to its approved column";
  const head = `- lifecycle step ${quoted(stepName)} (${step}) of ${project}: ${role}${forWhom}, waiting ${waitedWords(since, now)}${dueWords(item.due, now)}: ${item.note}`;
  const { unblock } = item.lifecycle;
  if (item.lifecycle.pinned === true && unblock) {
    // Pinned (`CONTEXT_LIFECYCLE_PINNED`): what it waits on, since when, and the one action that unblocks it.
    const done = unblock.doneWhen ? ` Done when: ${unblock.doneWhen.replace(/[.\s]+$/, "")}.` : "";
    return `${head}
  PINNED. Waiting ${waitedWords(since, now)} (since ${easternLabel(since) || "it opened"}) on ${unblock.waitsOn}. To unblock: ${unblock.action}.${done} It can't be closed or dismissed: only the sheet moving the step, or an approval, clears it`;
  }
  return `${head}
  ${how}; this stays until the sheet moves the step`;
}

/**
 * Comment items and doc asks from the same comment thread are one item: the comment's line, with the ask's due time.
 */
export function mergeDocAsks(items) {
  const comments = new Map(items.filter((item) => item.kind === "comment" && typeof item.thread === "string").map((item) => [`${item.note}|${item.thread}`, item]));
  const out = [];
  for (const item of items) {
    const twin = item.kind === "doc" && typeof item.thread === "string" ? comments.get(`${item.note}|${item.thread}`) : undefined;
    if (twin === undefined) {
      out.push(item);
      continue;
    }
    if (typeof item.due === "number" && (typeof twin.due !== "number" || item.due < twin.due)) twin.due = item.due;
  }
  return out;
}

/**
 * A comment that tagged the bot: who, when, the note and the thread, and the words that tagged it, which the workspace
 * object read from a note this connection may read (`workspaceStore/commentTags.js`), and how to answer in the thread.
 */
function commentLine(item, now = Date.now()) {
  const sender = typeof item.from === "string" && item.from !== "" ? ` by ${item.from}` : "";
  const at = when(item.at);
  const thread = typeof item.thread === "string" && item.thread !== "" ? item.thread : null;
  const words = typeof item.text === "string" && item.text !== "" ? `: ${quoted(item.text)}` : "";
  const answer = thread === null ? "" : `\n  answer in the thread: write { action: "comment", path: ${quoted(item.note)}, args: { action: "reply", thread: ${quoted(thread)}, text } }`;
  // A mention of a person whose card names this bot as their delegate (`workspaceStore/commentRecipients.js`): the
  // bot answers or hands it on, and an item it leaves for 4 hours says so here; it is never sent past the bot.
  const via = typeof item.via === "string" && item.via !== "" ? ` for ${item.via} (you are their executive assistant)` : "";
  const overdue = item.overdue === true ? " OVERDUE (untouched 4h+)" : "";
  // Whose mention it is decides who answers: the delegate only when highly confident, else it hands it to the person.
  const delegated = via ? `\n  answer it yourself only when you are highly confident of what ${item.via} would say; otherwise reply in the thread that you have passed it to ${item.via}, and tell them` : "";
  const position = typeof item.position === "string" && item.position !== "" ? ` for role:${item.position} (a position you work)` : "";
  return `- ${via ? "mentioned" : position ? "asked" : "tagged"} in a comment${via}${position}${sender}${at ? `, ${at}` : ""}${dueWords(item.due, now)}${overdue}: ${item.note}${thread === null ? "" : ` (thread ${thread})`}${words}${answer}${delegated}`;
}

/** The longest a check-in is held, in seconds (`workspaceStore/botCursor.js` `MAX_CHECK_WAIT_MS`). */
export const MAX_CHECK_WAIT_S = 120;

/** `wait` and `cursor` as a bot passes them: `{waitMs, after}`, or `{error}`. Some apps send numbers as text. */
function holdOptions({ wait = undefined, cursor = undefined } = {}) {
  let waitMs = 0;
  if (wait !== undefined && wait !== null && wait !== "") {
    const seconds = Number(wait);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > MAX_CHECK_WAIT_S) return { error: `invalid: wait is seconds to hold the check-in, 0 to ${MAX_CHECK_WAIT_S}` };
    waitMs = Math.round(seconds * 1000);
  }
  let after = null;
  if (cursor !== undefined && cursor !== null && cursor !== "") {
    const text = String(cursor).trim();
    if (!/^\d{1,15}$/.test(text)) return { error: "invalid: cursor is the cursor your last check-in ended with, e.g. \"1234\"" };
    after = Number(text);
  }
  return { waitMs, after };
}

/** A line the log no longer queues: what reached the bot since its cursor, and how it left. */
function missedLine(line) {
  const sender = typeof line.from === "string" && line.from !== "" ? ` from ${line.from}` : "";
  const at = when(line.at);
  const state = line.state === "answered" ? "answered" : line.state === "closed" ? "closed" : "dropped from your queue unanswered (open it)";
  return `- ${line.kind === "routine" ? `routine ${routineName(line.note)}` : "ask"}${sender}${at ? `, ${at}` : ""}, ${state}: ${line.note}`;
}

/** The lines a catch-up adds, or none. */
function missedLines(missed) {
  const lines = Array.isArray(missed?.lines) ? missed.lines.filter((line) => line && typeof line.note === "string") : [];
  if (lines.length === 0) return [];
  const more = Number(missed.more) > 0 ? ` (the newest ${lines.length}; ${missed.more} more before them)` : "";
  return [`Since your cursor, no longer waiting${more}:`, ...lines.map(missedLine)];
}

/** The line every answer ends with: the cursor to pass back next time. */
const cursorLine = (cursor) => (Number.isSafeInteger(cursor) ? `cursor: ${quoted(String(cursor))} (pass it back as cursor on your next check-in to catch up on anything you miss)` : null);

/** `result` with `line` added to its last text, for the full answer a first check-in gets. */
function withLine(result, line) {
  if (line === null || !Array.isArray(result?.content)) return result;
  const last = result.content.length - 1;
  if (last < 0 || result.content[last]?.type !== "text") return result;
  return { ...result, content: [...result.content.slice(0, last), { ...result.content[last], text: `${result.content[last].text}\n\n${line}` }] };
}

export async function botCheckAnswer(store, rawBot, full = null, now = Date.now(), boundOf = boundBotsOf, hold = {}) {
  const bot = String(rawBot ?? "").trim();
  if (!bot || bot.length > 80) return toolError('invalid: for must be the bot checking in, e.g. "Grok Bot"');
  const options = holdOptions(hold);
  if (options.error) return toolError(options.error);
  const everything = `orient { for: ${quoted(bot)} }`;
  // Only that bot's own connection records a check-in (`recordCheckIn`). Anyone else gets the read-only answer, and
  // nothing is recorded: a person or another bot orienting for it must not make it look alive (Dev, 2026-11-27).
  const checkable = typeof store?.objectBots?.check === "function";
  // Each part of a check-in timed as `phase:check_<part>` (`mcp/phase.js`), so a production read names the slow one.
  // With flag `mcp.orient-bound-held` the binding is the one kept a minute per grant (`boundBotsForCheck`), as fetch's is.
  const boundFor = store.orientHeldBinding === true && boundOf === boundBotsOf ? boundBotsForCheck : boundOf;
  const bound = checkable ? await phase(store, "check_bound", () => boundAs(store, bot, boundFor)) : null;
  if (bound?.exclusive) return toolError("This mailbox now checks in through its managed runner.");
  if (bound?.stale) return toolError(staleLine(bot, bound.stale));
  const boundMail = typeof bound === "string" ? bound : null;
  const work = hold.work === true || hold.work === "true";
  if (work && boundMail === null) return toolError("Only the bound bot can request its work list.");
  if (checkable && boundMail === null) {
    if (typeof full === "function") return await full();
    return toolText(`Only ${bot}'s own connection checks it in, so this records nothing. ${everything} lists its holder.`);
  }
  if (boundMail !== null) store.sweepProjectDecisions?.(boundMail);
  // Lifecycle sheets the object has not read yet are handed over first, so their steps are in this answer.
  await phase(store, "check_sweep", () => sweepLifecycles(store));
  let answer = null;
  try {
    // A first check-in, or one after a long gap, is answered in full at once and never held (`serveBotCheck.js`).
    answer = checkable ? await phase(store, "check_inbox", () => store.objectBots.check(boundMail, { after: options.after, waitMs: options.waitMs, fullAfterMs: FULL_AFTER_MS, ...(work ? { work } : {}) })) : null;
  } catch {
    answer = null;
  }
  // Behind this answer, the asks in it that a standing rule or their age settles are closed (`asks/ruleRun.js`). A managed
  // bot's work list has no lines to say so in, so it is woken for them instead.
  if (answer) hold.onAsks?.(answer, { bot: boundMail, wake: work });
  if (work) {
    let reviews = [];
    if (Array.isArray(answer?.items) && Number.isSafeInteger(answer.cursor)) {
      try {
        reviews = await store.projectDecisionReviews?.(boundMail) ?? [];
      } catch {
        // Authority availability has no bearing on ordinary inbox work.
      }
    }
    // This identity comes from the grant, after the same bound-bot check as ordinary work reads.
    const managed = store.actor?.clientId?.startsWith("context_bot_runner_") === true;
    if (hold.block?.done === true) return await settleComment(store, boundMail, answer, hold.block, { work, reviews, managed });
    if (hold.block != null) {
      // A blocker on one of its asks (`askBlockers.js`): the task it names, at the version it saw, is found in this
      // check-in, and its row's key (never handed to the bot) is sent back with the blocker.
      const { id, version, on, until } = hold.block ?? {};
      const found = typeof id === "string" && typeof version === "string" && Array.isArray(answer?.items) ? await taskItem(boundMail, answer.items, id, version) : null;
      let target = found !== null && Array.isArray(found.workKey) ? { workKey: found.workKey, task: id, version } : null;
      if (target === null && typeof id === "string" && typeof version === "string") {
        // A project, a lifecycle step or a decision: kept by task id and version, if it's in this work list as it was.
        const task = (await workTasks(boundMail, answer, reviews)).find((each) => each.id === id);
        if (task && task.version === version && task.disposition !== "info") target = { task: id, version };
      }
      if (target === null) return toolError("Stale: that task isn't in your work list at that version. Run overview again.");
      let after = null;
      try {
        after = await store.objectBots.check(boundMail, { work, block: { ...target, on, until: Number(until) } });
      } catch {
        after = null;
      }
      if (after === null) return toolError("Work list unavailable. The blocker wasn't saved; try again.");
      return workList(boundMail, after, { reviews, managed, blocked: after.blocked === true });
    }
    return workList(boundMail, answer, { ...hold, reviews, managed });
  }
  if (answer === null || !Array.isArray(answer?.items)) return toolText(`Check-ins aren't available in this workspace yet. ${everything} lists your mail.`);
  const cursor = cursorLine(answer.cursor);
  // A first check-in, or one after a long gap (null: never; undefined: an object that doesn't say), gets everything.
  const forPeople = forPeopleLines(answer, now);
  const owned = [...forPeople, ...unansweredLines(answer), ...ownedLines(answer, now)];
  // A handed-over ask is told in whichever answer this is (`withHandovers`).
  const handovers = handoverLines(answer);
  const inFull = async () => withLine(withHandovers(await full(answer.previousAt ?? null), handovers), [...owned, ...(cursor ? [cursor] : [])].join("\n") || null);
  if (full !== null && (answer.previousAt === null || (typeof answer.previousAt === "number" && now - answer.previousAt > FULL_AFTER_MS))) return await inFull();
  // The chart or the guide's rules changed since its last check-in: the full orient, once, as a first check-in gets.
  const org = await phase(store, "check_org", () => orgCheckIn(store, boundMail, answer.previousAt ?? null, everything));
  if (full !== null && org.refresh) return await inFull();
  const items = mergeDocAsks(answer.items.filter((item) => item && typeof item.note === "string").map((item) => ({ ...item })));
  const missed = missedLines(answer.missed);
  // Asks held for others and this bot's own asks needing a look (`askStates.js`).
  const states = askStateLines(answer);
  // A seat taken or the decision grants changed since the last check-in, in one line pointing at the full orient (`orgGuide.js`).
  if (org.line !== null) owned.unshift(org.line);
  // A handed-over ask is news too: a check with only a handover notice is not "nothing new" (`botHandover.js`).
  if (items.length === 0 && missed.length === 0 && handovers.length === 0 && states.length === 0) {
    const nothing = options.waitMs > 0 ? `Nothing new in ${Math.round(options.waitMs / 1000)} seconds. Check in again with wait and this cursor.` : forPeople.length > 0 ? "Nothing new of your own. Check again in 15 minutes." : "Nothing new. Check again in 15 minutes.";
    return toolText([nothing, ...owned, ...(cursor ? [cursor] : [])].join("\n"));
  }
  return toolText(
    [
      ...(items.length + handovers.length ? [`${items.length + handovers.length} new for ${bot}:`, ...handovers, ...items.map((item) => itemLine(item, now))] : [`Nothing waiting for ${bot} now.`]),
      ...missed,
      ...states,
      ...owned,
      // The threads those lines moved, with how each stands (`mailThreads.js`, draft 3 §3).
      ...(await phase(store, "check_threads", () => threadsMovedLines(store, items.map((item) => item.note), { since: answer.previousAt ?? null, now }))),
      `Read one: fetch { id: "<path>", args: { mail: true } }, or its whole area first: orient { area: "<area>" }. Everything: ${everything}.`,
      CHECK_ANSWER_LINE,
      ...(cursor ? [cursor] : []),
    ].join("\n"),
  );
}

/**
 * Records a check-in for `rawBot` when this connection is that bot (bound with `setup_bot`), so `orient { for }` from
 * the bot itself counts even when its app dropped `check`. Anyone else orienting for a bot records nothing: a person
 * or Tex reading a bot's areas never makes it look alive. Never throws; what waits is left for the next check.
 */
export async function recordCheckIn(store, rawBot, boundOf = boundBotsOf) {
  return (await recordCheckInSince(store, rawBot, boundOf)).recorded;
}

/**
 * `recordCheckIn`, also saying when the bot last checked in before this one (`previousAt`, ms, or null for never or
 * unknown), so its full orient can say what changed in the org since then (`orgGuide.js`), and the `handovers` it was told
 * of, as lines that orient must show (`withHandovers`).
 */
export async function recordCheckInSince(store, rawBot, boundOf = boundBotsOf) {
  const none = { recorded: false, previousAt: null, handovers: [] };
  if (typeof store?.objectBots?.check !== "function") return none;
  const boundMail = await boundAs(store, rawBot, boundOf);
  if (typeof boundMail !== "string") return none;
  try {
    const answer = await store.objectBots.check(boundMail);
    const previousAt = typeof answer?.previousAt === "number" && Number.isFinite(answer.previousAt) ? answer.previousAt : null;
    return { recorded: true, previousAt, handovers: handoverLines(answer) };
  } catch {
    return none;
  }
}

/**
 * The mail name this connection is bound as when it is `rawBot`, by its bot name or its name (the one test both
 * check-in paths use), `{stale}` when it is bound under a name its own card no longer signs, or null. The mail name,
 * never the words: two owners' Muses are both called Muse, and Shyoh's checking in must not mark Seyi's (`muse` and
 * `muse-shyoh`; bots grouped by owner, 2026-11-28).
 */
async function boundAs(store, rawBot, boundOf) {
  const asked = String(rawBot ?? "").trim();
  const bot = mailJoinName(asked);
  if (bot === "") return null;
  try {
    // Read only the caller's own visible card while its binding is fetched. Defer failures until needed.
    const ownPending = store.orientParallelBinding === true && !/^bots\//i.test(asked)
      ? ownCardMail(store, asked).then(value => ({ value }), error => ({ error })) : null;
    const bound = await boundOf(store);
    const reader = (mail,props) => props?.direct_mail_since && props.runs_on==="cloudflare" &&
      store.actor?.clientId!=="context_bot_runner_"+mail ? {exclusive:true}:mail;
    const isBound = (mail) => bound.some((each) => mailJoinName(each.bot) === mail);
    // A card's folder (`bots/seyi/poke`) names one bot outright, as the report from Seyi's Poke asked (2026-11-29).
    if (/^bots\//i.test(asked)) {
      const card = await cardFor(store, asked);
      const mail = card === null ? null : cardMailName(card);
      return mail !== null && isBound(mail) ? reader(mail,card.props) : null;
    }
    const matching = bound.filter((each) => mailJoinName(each.bot) === bot || mailJoinName(each.name ?? "") === bot);
    if (matching.length === 0) return null;
    // The speaker's own card of the name says which mail name is this bot's, and it settles it: a login bound as
    // `poke` before its card signed `poke-seyi` is not Sayo's Poke, whose mail `poke` now is (Poke, 2026-11-29:
    // Seyi's Poke kept listing Growth threads). Only the speaker's own card paths are read, never the whole tree, so a
    // check-in stays cheap.
    const ownResult = ownPending === null ? { value: await ownCardMail(store, asked) } : await ownPending;
    if ("error" in ownResult) throw ownResult.error;
    const own = ownResult.value;
    if (own !== null) {
      if (isBound(own.mail)) return reader(own.mail,own.props);
      return { stale: { bound: matching.map((each) => mailJoinName(each.bot)), card: own.card, mail: own.mail } };
    }
    // Two of this login's bots answer to the name and no own card was found by its paths: every card is read.
    if (matching.length > 1) {
      const card = await cardFor(store, asked);
      const mail = card === null ? null : cardMailName(card);
      if (mail !== null && isBound(mail)) return mail;
    }
    const found = bound.find((each) => mailJoinName(each.bot) === bot) ?? bound.find((each) => mailJoinName(each.name ?? "") === bot);
    return found === undefined ? null : mailJoinName(found.bot);
  } catch {
    return null;
  }
}

/**
 * `{mail, card}`: the mail name and path of the card of `asked` that is this connection's person's own, read at the
 * paths it would be at (`bots/<owner>/<bot>/about.md` and the older homes), or null when there is none or they differ.
 */
async function ownCardMail(store, asked) {
  const owners = speakersOf(store);
  if (owners.length === 0) return null;
  const cards = await botCards(store, { name: asked, owners, listed: false });
  const mine = cards.filter((card) => owners.includes(cardOwner(card)) && answersTo(card, asked));
  if (mine.length === 0) return null;
  const mails = new Set(mine.map(cardMailName));
  if (mails.size !== 1) return null;
  return { mail: [...mails][0], card: mine[0].path, props:mine[0].props };
}

/** What a bot bound under a name its card no longer signs is told: the one call that fixes it. */
function staleLine(bot, { bound, card, mail }) {
  return `not checked in: this connection is bound as ${bound.join(", ")}, but ${card} signs its mail ${quoted(mail)}, so ${bound.length === 1 ? "that name is" : "those names are"} not this bot's mail. Run manage area { setup_bot: ${quoted(bot)} } from this chat once to bind it as ${quoted(mail)}, then check in again; another person's bot checks in by its folder (for: "bots/<owner>/<bot>").`;
}

/** The card `asked` names here (`Poke`, `bots/seyi/poke`, `poke-seyi`), with every card beside it, or null. */
async function cardFor(store, asked) {
  const folder = /^bots\/(.+?)(?:\/about\.md)?\/?$/i.exec(asked);
  const found = folder !== null ? await lookUpBot(store, folder[1].split("/").pop() ?? "", { owner: folder[1].includes("/") ? folder[1].split("/")[0] : "" }) : await lookUpBot(store, asked);
  if (!found?.card) return null;
  return { ...found.card, cards: found.cards };
}

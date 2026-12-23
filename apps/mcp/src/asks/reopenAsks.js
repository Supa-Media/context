/**
 * The one act behind opening a closed ask again (SUPA-292): the page's Reopen and Undo, and a bot fighting back for an
 * ask it still needs, all call this.
 *
 *   reopenAsks(store, session, { asks, reason, acting })
 *     asks     1 to 50 ids as the list gives them: "ob-12", or "wait-<thread id>"
 *     reason   why, one line of at most 200 characters, or null
 *     acting   as `closeAsks.js` takes it: null for the person themselves, or the bot they act as
 *   → { results: [{ ask, outcome: "reopened" | "already" | "refused", ref, told, problem? }] }, or { problem }
 *
 * **Who may**: whoever may edit the note it lives in, as with closing one, and only the workspace's own policy narrows it
 * (`askPolicy.js`). An ask that was answered is not opened again: a reply in its thread does that.
 *
 * What it does: an ask from mail gets a line in its thread to whoever it was on, so the thread waits on them again; one
 * from a page's comment gets a reply there; one from a line of a page gets neither, as nobody is named to tell. Then the
 * ask is put back as it was (`workspaceStore/asks/reopenAsks.js`), and the bots that asked it and closed it are each
 * woken once. A person who closed it sees it in Closed for you.
 */

import { SAY } from "../live/mailSay.js";
import { MAX_ASKS, MAX_REASON } from "../workspaceStore/askCloses.js";
import { open as openAct, readOnlyFor } from "./closeAsks.js";

const SAID = {
  asks: `Pick between 1 and ${MAX_ASKS} asks.`,
  reason: `Keep the reason to one line under ${MAX_REASON} characters.`,
  missing: "That ask isn't here any more, or you can't open it.",
  readOnly: "You can read this note but not change it, so you can't reopen its asks.",
  review: "This one was decided. Ask for a new review instead.",
  step: "This is a project's next step. It moves with the project.",
  answered: "This one was answered. Reply in its conversation instead.",
  archived: "This conversation is in the archive. Start a new one instead.",
};
/** How many notes are written at once, as many as a close writes (`closeAsks.js`). */
const NOTES_AT_ONCE = 6;

const text = (value, max = 256) => typeof value === "string" && value.trim() !== "" && value.length <= max;

function refusalOf(act, said, reason) {
  if (said.found !== true) return SAID.missing;
  if (said.source === "review") return SAID.review;
  if (said.step) return SAID.step;
  if (!act.mayEdit(said.path)) return readOnlyFor(act, said, "reopen", SAID.readOnly);
  if (said.open) return null;
  if (said.closed === null) return SAID.answered;
  if (said.wait !== null && !said.live) return SAID.archived;
  return act.policy(said, { op: "reopen", reason });
}

/** The line or comment that says one is open again, `{ mail }` or `{ comment }`, or `{}` where there is nobody to tell. */
function lineOf(act, said, reason) {
  const words = reason === null ? "Opened this ask again." : `Opened this ask again: ${reason}`;
  if (said.source === "comment") return said.comment === null ? {} : { comment: { thread: said.comment, text: words } };
  if (!said.live) return {};
  const line = { text: words, reply_to: said.thread };
  // Somebody else is waited on there now, or whoever it was on is the one opening it: a line that moves nothing.
  if (!said.ended) return { mail: { ...line, kind: "ack" } };
  return { mail: said.to === null || act.names.has(said.to) ? { ...line, to: "everyone" } : { ...line, to: said.to, kind: "ask" } };
}

/**
 * Every line of one note, those to one reader in one save: `[{ said, problem? }]`. The lines that open their threads go
 * before the ones that only say so, which may be in the same thread.
 */
async function writeNote(act, group, reason) {
  const threads = new Set();
  const lines = group.map((said) => {
    // The first ask back in a thread opens it: the next ones only say so.
    const again = threads.has(said.thread) ? { ...said, ended: false } : said;
    threads.add(said.thread);
    return { said, ...lineOf(act, again, reason) };
  });
  const { path } = group[0];
  const saves = new Map();
  for (const line of lines.filter((each) => each.mail !== undefined)) {
    const key = `${line.mail.kind ?? "note"} ${line.mail.to ?? ""}`;
    saves.set(key, [...(saves.get(key) ?? []), line]);
  }
  const written = (these, results) => these.forEach((line, index) => Object.assign(line, { problem: results[index].problem }));
  for (const these of [...saves.values()].sort((a, b) => Number(a[0].mail.kind === "ack") - Number(b[0].mail.kind === "ack"))) {
    written(these, await act.mailAll(path, these.map((line) => line.mail)));
    // A position the org chart no longer has, or somebody who left, can't be written to; that must not leave their asks shut.
    const unreached = these.filter((line) => line.mail.to !== undefined && [SAY.badSeat, SAY.left].includes(line.problem));
    if (unreached.length > 0) written(unreached, await act.mailAll(path, unreached.map(({ mail: { kind: _ask, ...line } }) => ({ ...line, to: "everyone" }))));
  }
  const replies = lines.filter((line) => line.comment !== undefined);
  if (replies.length > 0) written(replies, await act.commentAll(path, replies.map((line) => line.comment)));
  return lines;
}

/** The bots that asked and closed, each woken once for a note: of its thread, or of the note where it has several. */
function wakesOf(act, opened) {
  const wakes = new Map();
  for (const { said } of opened) {
    for (const bot of new Set([said.askerIsBot ? said.asker : null, said.closerIsBot ? said.closed.by : null])) {
      if (bot === null || act.names.has(bot)) continue;
      const key = `${bot} ${said.noteId}`;
      const one = { bot, noteId: said.noteId, thread: said.source === "mail" ? said.thread : null, topic: said.topic, from: act.signed };
      wakes.set(key, wakes.has(key) ? { ...one, thread: null, topic: null } : one);
    }
  }
  return [...wakes.values()];
}

/** What each came to, once its line is written: all of them put back in one call. */
async function putBack(act, lines, reason) {
  const refused = lines.filter((line) => line.problem !== undefined).map(({ said, problem }) => ({ ask: said.ask, outcome: "refused", told: false, problem }));
  const opened = lines.filter((line) => line.problem === undefined);
  if (opened.length === 0) return refused;
  const fields = {
    items: opened.map(({ said }) => ({ ask: said.ask, known: said.known, since: said.wait?.since ?? said.since, due: said.due_at, closed: said.closed, wait: said.wait, asker: said.asker })),
    by: act.by,
    signed: act.signed,
    reason,
    wake: wakesOf(act, opened),
  };
  // The lines are saved by now, so a lost answer is asked for once more: a second time it answers "already".
  const answer = (await act.ask("reopen", fields)) ?? (await act.ask("reopen", { ...fields, wake: [] }));
  const results = new Map((answer?.results ?? []).map((each) => [each.ask, each]));
  return [
    ...refused,
    ...opened.map(({ said }) => {
      const { outcome, ref } = results.get(said.ask) ?? {};
      if (outcome === "reopened" || outcome === "already") return { ask: said.ask, outcome: "reopened", ref, told: said.askerIsBot && !act.names.has(said.asker) };
      return { ask: said.ask, outcome: "refused", told: false, problem: outcome === "missing" ? SAID.missing : SAY.busy };
    }),
  ];
}

export async function reopenAsks(store, session, { asks, reason = null, acting = null } = {}) {
  if (!Array.isArray(asks) || asks.length < 1 || asks.length > MAX_ASKS || !asks.every((ask) => text(ask))) return { problem: SAID.asks };
  const why = reason === null || (typeof reason === "string" && reason.trim() === "") ? null : reason;
  if (why !== null && (typeof why !== "string" || why.trim().length > MAX_REASON || /[\u0000-\u001f\u007f]/.test(why.trim()))) return { problem: SAID.reason };
  if (acting !== null && !text(acting?.bot)) return { problem: SAY.unreadable };
  const act = await openAct(store, session, acting);
  if (act === null) return { problem: SAY.busy };
  const wanted = [...new Set(asks)];
  const looked = await act.ask("reopen", { asks: wanted });
  if (looked === null) return { problem: SAY.busy };
  const results = new Map();
  const notes = new Map();
  for (const said of looked.asks) {
    const problem = refusalOf(act, said, why);
    if (problem !== null) results.set(said.ask, { ask: said.ask, outcome: "refused", told: false, problem });
    else if (said.open) results.set(said.ask, { ask: said.ask, outcome: "already", ...(said.ref ? { ref: said.ref } : {}), told: false });
    else notes.set(said.noteId, [...(notes.get(said.noteId) ?? []), said]);
  }
  const waiting = [...notes.values()];
  const lines = [];
  const work = async () => {
    for (let group = waiting.shift(); group !== undefined; group = waiting.shift()) {
      const mine = group;
      lines.push(...(await writeNote(act, mine, why?.trim() ?? null).catch((error) => {
        console.error(JSON.stringify({ event: "ask_reopen_failed", error: String(error?.name ?? "Error").slice(0, 40) }));
        return mine.map((said) => ({ said, problem: SAY.busy }));
      })));
    }
  };
  await Promise.all(Array.from({ length: Math.min(NOTES_AT_ONCE, waiting.length) }, work));
  for (const result of await putBack(act, lines, why?.trim() ?? null)) results.set(result.ask, result);
  const answered = asks.map((ask) => results.get(ask) ?? { ask, outcome: "refused", told: false, problem: SAY.busy });
  const count = (outcome) => answered.filter((each) => each.outcome === outcome).length;
  console.log(JSON.stringify({ event: "asks_reopened", bot: acting !== null, reopened: count("reopened"), already: count("already"), refused: count("refused") }));
  return { results: answered };
}

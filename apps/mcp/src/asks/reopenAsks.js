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
import { open as openAct } from "./closeAsks.js";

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
/** How many notes are written at once; the asks in one note go in turn, since each line is a save of it. */
const NOTES_AT_ONCE = 4;

const text = (value, max = 256) => typeof value === "string" && value.trim() !== "" && value.length <= max;

function refusalOf(act, said, reason) {
  if (said.found !== true) return SAID.missing;
  if (said.source === "review") return SAID.review;
  if (said.step) return SAID.step;
  if (!act.mayEdit(said.path)) return SAID.readOnly;
  if (said.open) return null;
  if (said.closed === null) return SAID.answered;
  if (said.wait !== null && !said.live) return SAID.archived;
  return act.policy(said, { op: "reopen", reason });
}

/** The line or comment that says it is open again: `{}`, or `{ problem }`. */
async function tell(act, said, reason) {
  const words = reason === null ? "Opened this ask again." : `Opened this ask again: ${reason}`;
  if (said.source === "comment") return said.comment === null ? {} : await act.comment(said.path, said.comment, words);
  if (!said.live) return {};
  // Somebody else is waited on there now, or whoever it was on is the one opening it: a line that moves nothing.
  if (!said.ended) return await act.mail(said.path, { text: words, reply_to: said.thread, kind: "ack" });
  if (said.to === null || act.names.has(said.to)) return await act.mail(said.path, { text: words, reply_to: said.thread, to: "everyone" });
  const asked = await act.mail(said.path, { text: words, reply_to: said.thread, to: said.to, kind: "ask" });
  // A position the org chart no longer has can't be written to; that must not leave its ask shut.
  return asked.problem === SAY.badSeat ? await act.mail(said.path, { text: words, reply_to: said.thread, to: "everyone" }) : asked;
}

async function reopenOne(act, said, reason) {
  const written = await tell(act, said, reason);
  if (written.problem !== undefined) return { ask: said.ask, outcome: "refused", told: false, problem: written.problem };
  const bots = new Set([said.askerIsBot ? said.asker : null, said.closerIsBot ? said.closed.by : null].filter((bot) => bot !== null && !act.names.has(bot)));
  const fields = {
    items: [{ ask: said.ask, known: said.known, since: said.wait?.since ?? said.since, due: said.due_at, closed: said.closed, wait: said.wait, asker: said.asker }],
    by: act.by,
    signed: act.signed,
    reason,
    wake: [...bots].map((bot) => ({ bot, noteId: said.noteId, thread: said.source === "mail" ? said.thread : null, topic: said.topic, from: act.signed })),
  };
  // The line is saved by now, so a lost answer is asked for once more: a second time it answers "already".
  const answer = (await act.ask("reopen", fields)) ?? (await act.ask("reopen", { ...fields, wake: [] }));
  const { outcome, ref } = answer?.results?.[0] ?? {};
  if (outcome === "reopened" || outcome === "already") return { ask: said.ask, outcome: "reopened", ref, told: said.askerIsBot && bots.has(said.asker) };
  return { ask: said.ask, outcome: "refused", told: false, problem: outcome === "missing" ? SAID.missing : SAY.busy };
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
  const work = async () => {
    for (let group = waiting.shift(); group !== undefined; group = waiting.shift()) {
      const threads = new Set();
      for (const said of group) {
        // The first ask back in a thread opened it: the next ones only say so.
        const again = threads.has(said.thread) ? { ...said, ended: false } : said;
        threads.add(said.thread);
        const result = await reopenOne(act, again, why?.trim() ?? null).catch((error) => {
          console.error(JSON.stringify({ event: "ask_reopen_failed", error: String(error?.name ?? "Error").slice(0, 40) }));
          return { ask: said.ask, outcome: "refused", told: false, problem: SAY.busy };
        });
        results.set(said.ask, result);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(NOTES_AT_ONCE, waiting.length) }, work));
  const answered = asks.map((ask) => results.get(ask) ?? { ask, outcome: "refused", told: false, problem: SAY.busy });
  const count = (outcome) => answered.filter((each) => each.outcome === outcome).length;
  console.log(JSON.stringify({ event: "asks_reopened", bot: acting !== null, reopened: count("reopened"), already: count("already"), refused: count("refused") }));
  return { results: answered };
}

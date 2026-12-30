/**
 * The one act behind closing and answering asks from Agent Mail's Asks list (SUPA-292): the page, the assistant's tool
 * and standing rules all call this, so an ask is closed one way whoever closes it.
 *
 *   closeAsks(store, session, { asks, reason, acting })
 *     asks     1 to 50 ids as the list gives them: "ob-12", or "wait-<thread id>"
 *     reason   why, one line of at most 200 characters; the asker reads it
 *     cant      true where whoever owes them can't or won't do them, rather than has
 *     acting   null when the person closes it themselves, or { person, bot, power, rule, ruleName }: the account a bot
 *              acts for, the bot's mail name, and the power or rule it says it acts under. By a standing rule, `bot` is
 *              null where the person's own app runs it, and `reason` is left out: the rule's own words are the reason
 *     wakeAsker true where the bot closing an ask is the one that asked and did not choose to: it is told all the same
 *     quiet     true where nobody needs to act on the close: the line is written and no bot is woken to read it
 *   → { results: [{ ask, outcome: "closed" | "already" | "refused", ref, told, problem? }] }, or { problem }
 *
 * **Who may close one**: whoever may edit the note it lives in, whoever owes it (Seyi, 2026-12-22). There is no check of
 * a power here and none for a caller to make, and only the workspace's own policy narrows it (`askPolicy.js`). What keeps it honest is the record: the receipt says who closed it, for
 * whom and why, whoever asked is told, and anyone who may edit the note can open it again.
 *
 * What it does, by where the ask is:
 *
 *   mail              a close line in the thread with the reason, and the bot that asked is woken once to read it. Where
 *                     somebody else still owes an answer in that thread, a quiet line instead, so theirs stays open
 *   a page's comment  a reply in that comment thread with the reason, left unresolved; the thread resolved where it is an
 *                     answer waiting for whoever asked
 *   a line of a page  the receipt alone: nothing records who wrote the line, so there is nobody to tell
 *   a review, or a project's pinned step   refused: one needs a decision, the other clears as its sheet moves on
 *
 * The line is written before the receipt, through the same tools a bot uses, so a note that cannot be written closes
 * nothing. One ask that fails never fails the others.
 *
 * However many there are, each note is read and saved once with every line it gets, and all the receipts are one call.
 * A line that cannot go with the others is sent alone, so why it was refused is said of it and not of them.
 */

import { actorFor } from "../context/identity.js";
import { SAY, sayRefusal } from "../live/mailSay.js";
import { boundBotsOf } from "../mail/boundBot.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { speakerOf, speakersOf } from "../tools/notes/botCards.js";
import { toolCommentNote } from "../tools/notes/comment.js";
import { toolMailNote } from "../tools/notes/mail.js";
import { appSigner, sentLineOf, wantsSentLine } from "../tools/notes/mailPerson.js";
import { listed } from "../tools/notes/mailRoleTo.js";
import { ESCALATION, fourMessagesOn } from "../tools/notes/fourMessages.js";
import { AS_IS, MORE, SETTLES, landed } from "../tools/notes/moreLines.js";
import { MAX_ASKS, MAX_REASON } from "../workspaceStore/askCloses.js";
import { readAskPolicy } from "./askPolicy.js";
import { mayEditNote } from "./mayEdit.js";

export { MAX_ASKS, MAX_REASON };
/** How many notes are written at once: as many requests as one Worker call keeps open. */
const NOTES_AT_ONCE = 6;

const SAID = {
  asks: `Pick between 1 and ${MAX_ASKS} asks.`,
  reason: "Say why in a few words.",
  longReason: `Keep the reason to one line under ${MAX_REASON} characters.`,
  missing: "That ask isn't here any more, or you can't open it.",
  readOnly: "You can read this note but not change it, so you can't close its asks.",
  review: "This one needs a decision. Open it to approve it, ask for changes or decline.",
  step: "This is a project's next step. It clears when the project moves on.",
  onPage: "Answer this one on its page.",
  rule: "That rule doesn't close this ask.",
  ruleApproval: "This ask is an approval, so a standing rule can't close it. Leave it for the person it's on.",
};

const text = (value, max = 256) => typeof value === "string" && value.trim() !== "" && value.length <= max;

function reasonProblem(reason) {
  if (typeof reason !== "string" || reason.trim() === "") return SAID.reason;
  return reason.trim().length > MAX_REASON || /[\u0000-\u001f\u007f]/.test(reason.trim()) ? SAID.longReason : null;
}

/** Why whoever may only read the note is refused. A bot is told its way on: trying again never helps, and whoever asked wrote there. */
export function readOnlyFor(act, said, verb, otherwise) {
  if ((act.acting?.bot ?? null) === null) return otherwise;
  const other = said.asker === null || said.askerGone === true || act.names.has(said.asker) ? "someone who can edit it" : `${said.asker}, who asked`;
  return `You can read this note but not edit it, so you can't ${verb} its asks, and trying again won't change that. Mail ${other}, and ask them to ${verb} it.`;
}

/** `acting` read once: null, or false for one that is not whole. */
function actingOf(acting) {
  if (acting === null || acting === undefined) return null;
  const { person = null, bot = null, power = null, rule = null, ruleName = null } = acting;
  const optional = [person, power, ruleName].every((value) => value === null || text(value)) && (rule === null || text(rule, 1024));
  return (text(bot) || (bot === null && rule !== null)) && optional ? { person, bot, power, rule, ruleName } : false;
}

/** `lines` written in as few saves as hold them: together, then alone each one that did not go with the rest. */
async function inOneSave(lines, write, alone = false) {
  const one = async (line) => {
    const { result, at } = await write([line]);
    return result?.isError ? { problem: sayRefusal(result.content?.[0]?.text)[0] } : { at };
  };
  const together = alone || lines.length < 2 ? null : await write(lines);
  // One save's lines are to one reader: where that is nobody mail can reach, it is so of them all.
  if (together?.result?.isError && sayRefusal(together.result.content?.[0]?.text)[0] === SAY.badSeat) return lines.map(() => ({ problem: SAY.badSeat }));
  const more = together === null || together.result?.isError ? null : landed(together.result);
  const done = [];
  // A save that says nothing of the others wrote the first alone.
  if (together !== null && !together.result?.isError) done.push({ at: together.at });
  for (const line of lines.slice(done.length)) {
    const at = more?.[done.length - 1] ?? null;
    done.push(at === null ? await one(line) : { at: Date.parse(at) });
  }
  return done;
}

/** The session's own reach and names, as every ask of this act is judged and signed, or null where nothing serves it. */
export async function open(store, session, acting, { asIs = false } = {}) {
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client?.mailRows?.look !== "function") return null;
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return null;
  store.actor ??= actorFor(session);
  // The receipt names the bot, so it is one this connection is, never a name its caller passes along.
  const bot = acting?.bot ?? null;
  if (bot !== null && store.actor.helper?.mail !== bot && !(await boundBotsOf(store)).some((each) => each.bot === bot)) return null;
  const able = wantsSentLine(listed(store));
  const byHand = bot === null && appSigner(able, { bots: [], helper: null }) !== null;
  const { rules, overrides } = privacy;
  const at = [able, session.scope, rules, overrides];
  // Who is asking, as the reads take it (`mail/rowsRead.js`): a bot by its name, else the person and their handles.
  const who = { grantId: null, helper: bot, handles: speakersOf(able), ...reader.judged };
  const ask = async (op, fields) => {
    const answer = await reader.client.mailRows[op]({ ...fields, ...who }).catch(() => null);
    return answer === null || reader.settledBehind(answer) || answer.served !== true || answer.error !== undefined ? null : answer;
  };
  const policy = await readAskPolicy(able);
  const mailAll = async (path, lines) =>
    await inOneSave(lines, async (some) => {
      const [line, ...more] = some.map((each) => ({ ...each, ...(bot === null ? {} : { as: bot }), ...(byHand ? {} : { used: 0 }) }));
      const result = await toolMailNote(...at, { path, mail: line, [SETTLES]: true, ...(asIs || line[AS_IS] ? { [AS_IS]: true } : {}), ...(more.length === 0 ? {} : { [MORE]: more }) }, session);
      return { result, at: Date.parse(sentLineOf(result)?.at ?? "") };
    }, lines.some(line => line[ESCALATION] || line[AS_IS]));
  // A bot's replies may each be signed for somebody else, so those go one by one.
  const commentAll = async (path, replies) =>
    await inOneSave(replies, async (some) => {
      const [{ thread, text: words, resolve }, ...more] = some;
      if (resolve === true) return { result: await toolCommentNote(...at, { path, comment: { action: "resolve", thread, ...(bot === null ? {} : { as: bot }) } }), at: null };
      const result = await toolCommentNote(...at, { path, comment: { action: "reply", thread, text: words, ...(bot === null ? {} : { as: bot }) }, ...(more.length === 0 ? {} : { [MORE]: more }) });
      return { result, at: null };
    }, bot !== null || replies.some((each) => each.resolve === true));
  return {
    acting,
    policy: (said, { op, reason, driven }) => {
      const { source, path: note, thread, topic, asker: from, owedBy, position, since, due_at, approval } = said;
      const { bot = null, person = store.actor.userId, power = null, rule = null } = acting ?? {};
      return policy.refuse({ source, note, thread, topic, from, owedBy, position, since, due_at, approval, escalatedToMe: said.escalatedToMe, escalatedSeats: said.escalatedSeats }, { op, bot, person, driven, withdrawal: !rule && !store.actor.helper, names: acting === null ? speakersOf(able) : [], power, rule, reason });
    },
    by: bot ?? store.actor.userId,
    // As the asker's wake names the closer: a bot, or a person's handle, never an account id.
    signed: bot ?? speakerOf(able),
    names: new Set(bot === null ? speakersOf(able) : [bot]),
    /** What the standing rules of whoever this is for say of some asks, read from the asks' own rows (`asks/rules.js`). */
    ruled: async (asks) => (await ask("rules", { person: acting?.person ?? store.actor.userId, asks: asks.map(({ ask: id, asker, topic }) => ({ ask: id, from: asker, topic })) }))?.said ?? null,
    ask,
    look: async (asks, verify = false) => await ask("look", { asks, verify }),
    settle: async (fields) => (await ask("settle", fields)) ?? (await ask("settle", fields)),
    mayEdit: (path) => mayEditNote(able, session, privacy, path),
    /** Mail lines of one note, `{ at }` or `{ problem }` for each. An agent's line, a bot's or a person's own AI app's, says what it used; one from the Context app doesn't. */
    mailAll,
    /** Replies in one page's comments, `{ thread, text }` each, answered the same way. */
    commentAll,
    mail: async (path, line) => (await mailAll(path, [line]))[0],
    comment: async (path, thread, words) => (await commentAll(path, [{ thread, text: words }]))[0],
  };
}

/** Why an ask cannot be settled at all, or null. Nothing is written for one that cannot. */
function refusalOf(act, said, how) {
  if (said.found !== true) return SAID.missing;
  if (how.withdrawal && JSON.stringify(said.withdrawal) !== JSON.stringify(how.withdrawal)) return SAID.missing;
  if (said.source === "review") return SAID.review;
  if (said.step) return SAID.step;
  if (!act.mayEdit(said.path)) return readOnlyFor(act, said, "close", SAID.readOnly);
  if (said.open && how.fits !== undefined && said.approval) return SAID.ruleApproval;
  if (said.open && how.fits !== undefined && !how.fits.has(said.ask)) return SAID.rule;
  return said.open ? act.policy(said, { op: how.kind === "reply" ? "answer" : "close", reason: how.reason, driven: how.driven }) : null;
}

/** What each group of one note's asks came to as its lines were written, every line of the note in one save. */
async function writeNote(act, groups, { tell }) {
  const lines = await Promise.all(groups.map(async (group) => await tell(group[0], new Set(group.flatMap((said) => [said.ask, said.ref])))));
  const { path } = groups[0][0];
  for (const [kind, write] of [["mail", act.mailAll], ["comment", act.commentAll]]) {
    const these = lines.filter((line) => line[kind] !== undefined);
    if (these.length === 0) continue;
    const written = await write(path, these.map((line) => line[kind]));
    these.forEach((line, index) => Object.assign(line, written[index]));
  }
  return groups.map((group, index) => ({ group, line: lines[index] }));
}

/** Every line written, the ones of one note together and several notes at once. */
async function writeAll(act, open, how) {
  const notes = new Map();
  for (const said of open) {
    const threads = notes.get(said.noteId) ?? new Map();
    notes.set(said.noteId, threads);
    const key = `${said.source}:${said.thread}:${!!said.escalatedToMe}:${!!said.approval}`;
    threads.set(key, [...(threads.get(key) ?? []), said]);
  }
  const waiting = [...notes.values()].map((threads) => [...threads.values()]);
  const done = [];
  const work = async () => {
    for (let groups = waiting.shift(); groups !== undefined; groups = waiting.shift()) {
      const mine = groups;
      done.push(
        ...(await writeNote(act, mine, how).catch((error) => {
          console.error(JSON.stringify({ event: "ask_close_failed", error: String(error?.name ?? "Error").slice(0, 40) }));
          return mine.map((group) => ({ group, line: { problem: SAY.busy } }));
        })),
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(NOTES_AT_ONCE, waiting.length) }, work));
  return done;
}

/** Each bot that asked, told once for a note: of its thread, or of the note where several of its asks ended in it. */
function wakesOf(act, told) {
  const wakes = new Map();
  for (const { group: [first], line } of told) {
    if (line.wake !== true || !first.askerIsBot) continue;
    const key = `${first.asker} ${first.noteId}`;
    const one = { bot: first.asker, noteId: first.noteId, thread: first.thread, topic: first.topic, from: act.names.has(first.asker) ? "context" : act.signed };
    wakes.set(key, wakes.has(key) ? { ...one, thread: null, topic: null } : one);
  }
  return [...wakes.values()];
}

/** The lines, then every receipt in one call. */
async function settleAll(act, open, how) {
  const { kind, reason } = how;
  const { acting } = act;
  const all = await writeAll(act, open, how);
  const refused = all.filter(({ line }) => line.problem !== undefined);
  const written = all.filter(({ line }) => line.problem === undefined);
  // An ask that closed for its age is news to the bot that asked, though the close is signed as it.
  const told = written.filter(({ group: [first], line }) => line.told === true && first.asker !== null && !first.askerGone && (how.wakeAsker === true || !act.names.has(first.asker)));
  const settled = written.length === 0 ? null : await act.settle({
    items: written.flatMap(({ group, line }) => group.map((said) => ({ ask: said.ask, wait: said.wait, lineAt: Number.isSafeInteger(line.at) ? line.at : null }))),
    kind,
    by: act.by,
    signed: act.signed,
    reason,
    power: acting?.power ?? null,
    rule: acting?.rule ?? null,
    ruleName: acting?.ruleName ?? null,
    wake: how.quiet === true ? [] : wakesOf(act, told),
  });
  const results = new Map((settled?.results ?? []).map((each) => [each.ask, each]));
  return [
    ...refused.flatMap(({ group, line }) => group.map(({ ask }) => ({ ask, outcome: "refused", told: false, problem: line.problem }))),
    ...written.flatMap((each) => each.group.map(({ ask }) => {
      const { outcome, ref } = results.get(ask) ?? {};
      if (outcome === "closed" || outcome === "already") return { ask, outcome, ref, told: outcome === "closed" && told.includes(each) };
      return { ask, outcome: "refused", told: false, problem: outcome === "missing" ? SAID.missing : SAY.busy };
    })),
  ];
}

async function settle(act, asks, how) {
  const looked = await act.look(asks, !!how.withdrawal);
  if (looked === null) return { problem: SAY.busy };
  const results = new Map();
  const open = [];
  for (const said of looked.asks) {
    const problem = refusalOf(act, said, how);
    if (problem !== null) results.set(said.ask, { ask: said.ask, outcome: "refused", told: false, problem });
    else if (!said.open) results.set(said.ask, { ask: said.ask, outcome: "already", ...(said.ref ? { ref: said.ref } : {}), told: false });
    else open.push(said);
  }
  for (const result of await settleAll(act, open, how)) results.set(result.ask, result);
  const answered = asks.map((ask) => results.get(ask) ?? { ask, outcome: "refused", told: false, problem: SAY.busy });
  const count = (outcome) => answered.filter((each) => each.outcome === outcome).length;
  console.log(JSON.stringify({ event: "asks_settled", kind: how.kind, bot: (act.acting?.bot ?? null) !== null, rule: how.fits !== undefined, closed: count("closed"), already: count("already"), refused: count("refused") }));
  return { results: answered };
}

/**
 * Which of these asks the rule it is said to be under really closes, and the rule's own name and words. Read here, so a
 * close is never signed with a rule on its caller's word. `{ fits, say }`, or `{ problem }`.
 */
async function ruleOver(act, asks) {
  const looked = await act.look([...new Set(asks)]);
  const said = looked === null ? null : await act.ruled(looked.asks.filter((each) => each.found === true && each.open));
  if (said === null) return { problem: SAY.busy };
  const found = Object.entries(said).filter(([, each]) => each.then === "close" && each.rule.id === act.acting.rule);
  act.acting.ruleName = found[0]?.[1].rule.name ?? null;
  return { fits: new Set(found.map(([ask]) => ask)), say: found[0]?.[1].say ?? "" };
}

export async function closeAsks(store, session, { asks, reason, cant = false, acting = null, wakeAsker = false, quiet = false, withdrawal = null, driven = false } = {}) {
  if (!Array.isArray(asks) || asks.length < 1 || asks.length > MAX_ASKS || !asks.every((ask) => text(ask))) return { problem: SAID.asks };
  const as = actingOf(acting);
  if (as === false) return { problem: SAY.unreadable };
  const byRule = (as?.rule ?? null) !== null;
  const wrong = byRule ? null : reasonProblem(reason);
  if (wrong !== null) return { problem: wrong };
  const act = await open(store, session, as, { asIs: quiet || wakeAsker });
  if (act === null) return { problem: SAY.busy };
  const rule = byRule ? await ruleOver(act, asks) : null;
  if (rule?.problem !== undefined) return rule;
  const words = rule?.say ?? reason.trim();
  // Work that is finished ends its asks by itself; any other close is an Accept by whoever asked, or the answer of whoever
  // owes it ("can't" where they say so), which the send itself says and delivers (`tools/notes/fourMessages.js`).
  const four = !quiet && !wakeAsker && fourMessagesOn(store.env);
  const tell = (said, batch) => {
    // A reached lead signs their own resolution. Leave sibling turns intact.
    if (said.escalatedToMe && !said.approval && !cant && !byRule && !quiet && !wakeAsker) {
      if (said.source === "comment" && said.comment !== null) return { comment: { thread: said.comment, text: words }, told: true };
      if (!said.live || !said.turn || said.owing.some(ask => !batch.has(ask))) return {};
      return { mail: { close: said.thread, reason: words, [ESCALATION]: said.turn }, told: true, wake: true };
    }
    // Closing an approval is never a yes, and its line says so.
    const lead = said.approval ? "Closed without an answer" : "Closed this ask";
    if (said.source === "comment" && said.comment !== null && four) return { comment: said.accepts ? { thread: said.comment, resolve: true } : { thread: said.comment, text: cant ? `Can't: ${words}` : words }, told: true };
    if (said.source === "comment") return said.comment === null ? {} : { comment: { thread: said.comment, text: `${lead}: ${words}` }, told: true };
    if (!said.live) return {};
    if (four && !said.approval) return { mail: { close: said.thread, reason: words, ...(cant ? { cant: true } : {}) }, told: true };
    // Somebody else still owes an answer here: an `ack` leaves the thread as it stands, where a close would end theirs.
    const shared = said.owing.some((ask) => !batch.has(ask));
    const line = shared ? { text: `${said.approval ? lead : "Closed one ask here"}: ${words}`, reply_to: said.thread, kind: "ack" } : { close: said.thread, reason: said.approval ? `${lead}: ${words}`.slice(0, MAX_REASON) : words };
    if (said.approval) {
      line[AS_IS] = true;
      if (!shared && said.waitingTurn && !quiet) line[ESCALATION] = said.waitingTurn;
    }
    return { mail: line, told: true, wake: true };
  };
  return await settle(act, [...new Set(asks)], { kind: "close", reason: words, tell, wakeAsker, quiet, withdrawal, driven, ...(rule === null ? {} : { fits: rule.fits }) });
}

/**
 * One ask answered where it sits: the words go to whoever asked, and the ask is settled as a reply. `reply` writes a
 * line in a mail thread as the page's own reply does (`live/mailActRoute.js`), and answers `{ at }` or `{ problem }`.
 */
export async function answerAsk(store, session, { ask, text: words }, { reply }) {
  const act = await open(store, session, null);
  if (act === null) return { problem: SAY.busy };
  const tell = async (said) => {
    if (said.source === "comment" && said.comment === null) return { problem: SAID.onPage };
    if (said.source === "comment") return { comment: { thread: said.comment, text: words }, told: true };
    return said.live ? { ...(await reply(`${said.noteId}:${said.thread}`, words)), told: true } : { problem: SAID.missing };
  };
  return await settle(act, [ask], { kind: "reply", reason: null, tell });
}

/**
 * A person's standing rules run over the asks waiting on them (SUPA-292, `docs/decisions/ask-rules.md`): behind the
 * Asks page once it has its answer, behind the list their assistant reads (`tools/asks.js`), and behind the assistant's
 * own check-in, where those asks are in its inbox (`orient/botCheck.js`). An ask a rule fits is
 * closed through the one close act (`closeAsks.js`), so its asker is told, its receipt names the rule, and it is
 * reopened as any close is.
 *
 * It runs only in a session of the person the rules are for: their own app, or a bot on their account, signed as that
 * bot. Nothing here holds a permission of its own. At most `RUN_MAX` asks close behind one read, so a rule that catches
 * too much is noticed before it has done much.
 *
 * A rule whose closes were reopened `FOUGHT` times is turned off in its note, which says so in plain words.
 *
 * A Lab test chat reads the real list and closes nothing, so no rule runs behind one.
 *
 * `CONTEXT_ASK_RULES` set to `off` stops every rule from closing; they are still listed and matched.
 */

import { actorFor } from "../context/identity.js";
import { sandboxGateOf } from "../labSandbox/policy.js";
import { boundBotsOf } from "../mail/boundBot.js";
import { loadPrivacyState } from "../privacy/state.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { objectReader } from "../store/objectLookup.js";
import { CONSOLE_CLIENT_ID } from "../tools/notes/mailPerson.js";
import { stopRule } from "../tools/askRules.js";
import { mailRowsOn } from "../workspaceStore/mailRows/switch.js";
import { pullReader } from "./withdrawPull.js";
import { readAges } from "./ageJudge.js";
import { closeAsks } from "./closeAsks.js";
import { FOUGHT } from "./ruleMatch.js";
import { usable } from "./ruleNote.js";

export const RUN_MAX = 10;
const MAX_ASKS = 50;
/** Whose rules are running in this isolate: two reads close to each other do the work once. */
const running = new Set();

const rulesOn = (env) => mailRowsOn(env) && String(env?.CONTEXT_ASK_RULES ?? "").trim().toLowerCase() !== "off";

/** Who a close is signed by: null for the person in their own app, their one bot's mail name, or undefined for neither. */
async function signerOf(store, session) {
  if (session.actorClientId === CONSOLE_CLIENT_ID) return null;
  const helper = store.actor.helper?.mail;
  if (typeof helper === "string" && helper !== "") return helper;
  const bots = await boundBotsOf(store);
  return bots.length === 1 ? bots[0].bot : undefined;
}

/** One run: `{ closed, refused, stopped }`, or null where there was nothing to do or no way to do it. */
export async function runAskRules(store, session, { person, asks }) {
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client?.mailRows?.rules !== "function") return null;
  const answer = await reader.client.mailRows.rules({ person, asks: asks.slice(0, MAX_ASKS).map(({ ask, from, topic }) => ({ ask, from, topic })), ...reader.judged });
  if (reader.settledBehind(answer) || answer?.served !== true || answer.error !== undefined) return null;
  // What nobody has answered for days is read behind this one, and closes behind a later read.
  await noteAges(store, answer.unread);
  const said = Object.entries(answer.said);
  const closing = said.filter(([, each]) => each.then === "close").slice(0, RUN_MAX);
  // By the rule, not by an ask it fits: the asks it was reopened on are left alone, so it may fit none of those open now.
  const fought = answer.rules.filter((rule) => usable(rule) && rule.then === "close" && rule.reopened >= FOUGHT);
  if (closing.length === 0 && fought.length === 0) return null;
  store.actor ??= actorFor(session);
  const bot = await signerOf(store, session);
  if (bot === undefined) return null;

  const done = { closed: 0, refused: 0, stopped: 0 };
  for (const rule of new Set(closing.map(([, each]) => each.rule.id))) {
    const mine = closing.filter(([, each]) => each.rule.id === rule).map(([ask]) => ask);
    const { results = [] } = await closeAsks(store, session, { asks: mine, acting: { person, bot, rule } });
    done.closed += results.filter((each) => each.outcome === "closed").length;
    done.refused += mine.length - results.filter((each) => each.outcome !== "refused").length;
  }
  if (fought.length > 0) {
    const privacy = await loadPrivacyState(store);
    const access = { store, scope: session.scope, rules: privacy.rules, overrides: privacy.overrides };
    for (const rule of privacy.error ? [] : fought) if (await stopRule(access, rule)) done.stopped += 1;
  }
  return done;
}

async function noteAges(store, unread) {
  const done = await readAges(objectReader(store?.objectReading ?? {}), store?.env, unread);
  if (done !== null) console.log(JSON.stringify({ event: "ask_ages_read", ...done }));
}

/** Asks nobody has answered for days, read behind the answer that lists them (`tools/askRules.js`). */
export function readAgesBehind(store, session, unread) {
  if (Array.isArray(unread) && unread.length > 0 && mayRunBehind(store, session)) behind(store, "ages", "ask_ages", async () => (await noteAges(store, unread), null));
}

/** Whether anything may be closed behind this session's reads: never for a group chat, a test chat or a reader. */
const mayRunBehind = (store, session) =>
  rulesOn(store?.env) && typeof store.defer === "function" && sandboxGateOf(store.env) === null && !session?.labSandbox && hasScope(session, SCOPE_WRITE) && actorFor(session).groupChat !== true;

/** Work begun behind an answer already made, once at a time for `whose`; it never holds the answer, fails it or changes it. */
function behind(store, whose, event, work) {
  const key = `${store.objectReading?.workspaceId}:${whose}`;
  if (running.has(key)) return;
  running.add(key);
  store.defer(
    work()
      .then((done) => done !== null && console.log(JSON.stringify({ event, ...done })))
      .catch((error) => console.error(JSON.stringify({ event: `${event}_failed`, error: String(error?.name ?? "Error").slice(0, 40) })))
      .finally(() => running.delete(key)),
  );
}

/** The rules of the person this session is, over some asks waiting on them. */
export function runAskRulesBehind(store, session, { person, asks }) {
  if (!Array.isArray(asks) || asks.length === 0 || typeof person !== "string" || person === "" || person !== session?.actorUserId || !mayRunBehind(store, session)) return;
  behind(store, person, "ask_rules", async () => await runAskRules(store, session, { person, asks }));
}

/**
 * The same behind a bot's check-in: the asks of each person it assists (`workspaceStore/asks/forPerson.js`), by their
 * rules, then what is left of finished projects (`workspaceStore/asks/finishedAsks.js`), then what the bot itself asked
 * that nobody answered for days (`workspaceStore/asks/unanswered.js`).
 */
export function settleAsksOfCheck(store, session, { forPeople, unanswered, finished }, { bot, wake }) {
  for (const { whose, asks } of Array.isArray(forPeople) ? forPeople : []) runAskRulesBehind(store, session, { person: whose, asks });
  if (Array.isArray(finished) && finished.length > 0) closeFinishedBehind(store, session, finished, bot);
  if (Array.isArray(unanswered?.asks)) closeUnansweredBehind(store, session, unanswered, { bot, wake });
}

/** Asks about finished projects that wait on this bot or that it asked, closed by it. Nobody is woken: nothing is left to do. */
function closeFinishedBehind(store, session, finished, bot) {
  if (!mayRunBehind(store, session) || typeof bot !== "string") return;
  behind(store, `finished:${bot}`, "asks_finished", async () => {
    const done = { closed: 0, refused: 0 };
    const reasons = new Map();
    const closed = pullReader(store, session, bot);
    for (const { ask, projects, withdrawal } of finished) {
      if (withdrawal) {
        const subject = withdrawal.projects.length ? withdrawal.projects.join(", ") : await closed(withdrawal);
        if (!subject) continue;
        const why = withdrawal.projects.length ? "finished or parked" : "merged or closed";
        const reason = `Withdrawn because ${subject} is ${why}. No approval granted.`;
        const result = await closeAsks(store, session, { asks: [ask], reason, acting: { bot }, quiet: true, withdrawal });
        if (result.results?.[0]?.outcome === "closed") done.closed++;
        else done.refused++;
        continue;
      }
      const reason = `${projects.slice(0, 3).join(" and ")} ${projects.length === 1 ? "is" : "are"} finished. Reopen this if it's still needed.`;
      reasons.set(reason, [...(reasons.get(reason) ?? []), ask]);
    }
    for (const [reason, asks] of reasons) {
      const { results = [] } = await closeAsks(store, session, { asks, reason, acting: { bot }, quiet: true });
      done.closed += results.filter((each) => each.outcome === "closed").length;
      done.refused += asks.length - results.filter((each) => each.outcome !== "refused").length;
    }
    return done;
  });
}

/** A bot's own unanswered asks, closed by it for want of a reply. `closeAsks` reads the workspace's setting and the ask again first. */
function closeUnansweredBehind(store, session, { rule, asks, unread }, { bot, wake }) {
  if (!mayRunBehind(store, session) || typeof bot !== "string") return;
  behind(store, `bot:${bot}`, "asks_unanswered", async () => {
    await noteAges(store, unread);
    if (asks.length === 0) return null;
    const done = { closed: 0, refused: 0 };
    const mine = asks.slice(0, RUN_MAX);
    for (const person of new Set(mine.map((each) => each.whose))) {
      const theirs = mine.filter((each) => each.whose === person).map((each) => each.ask);
      const { results = [] } = await closeAsks(store, session, { asks: theirs, acting: { person, bot, rule }, wakeAsker: wake });
      done.closed += results.filter((each) => each.outcome === "closed").length;
      done.refused += theirs.length - results.filter((each) => each.outcome !== "refused").length;
    }
    return done;
  });
}

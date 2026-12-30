/**
 * `manage asks` (SUPA-292): `{ op: "list", for?, next? }`, someone's asks with the facts to sort them by, and
 * `{ op: "leave", asks, seen, why?, from? }`, those looked at and left for the person to decide, and
 * `{ op: "close", asks, reason, from? }`, those settled, and `{ op: "reopen", asks, reason?, from? }`, those closed that
 * somebody still needs, and `{ op: "later", asks, until }`, their own put off until a time, which tells nobody. For Tex, a person's assistant or any other agent. The workspace object answers (`workspaceStore/asks/list.js`), judging every
 * note for the caller; each note it drew on is judged again here by the rules this session reads, and where the two
 * differ, which only a rule changing that moment can cause, the whole answer is refused, as `mail/rowsRead.js` does.
 *
 * `rules` and `teach`, the person's standing rules for asks, are `askRules.js`.
 *
 * Who is calling is the session's, never an argument. A group chat and a guest have no asks to read.
 */

import { HEARTBEAT_CLIENT_ID, NOTE_RUN_CLIENT_ID, ROUTINES_CLIENT_ID, TEXTS_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { botOfClient, helperOfClient } from "../botRunner/runClient.js";
import { isPersonConnection } from "./notes/mailPerson.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { readAskPolicy } from "../asks/askPolicy.js";
import { closeAsks } from "../asks/closeAsks.js";
import { reopenAsks } from "../asks/reopenAsks.js";
import { labelOwnRequests } from "../asks/interactionHints.js";
import { readAgesBehind, runAskRulesBehind } from "../asks/ruleRun.js";
import { boundBotsOf } from "../mail/boundBot.js";
import { readerOf } from "../mail/rowsRead.js";
import { canSee } from "../privacy/engine.js";
import { objectReader } from "../store/objectLookup.js";
import { mailRowsOn } from "../workspaceStore/mailRows/switch.js";
import { RULE_TAKES, toolAskRules } from "./askRules.js";
import { toolError, toolText } from "./results.js";

const BUSY = "The workspace could not answer just now. Nothing was changed. Ask again in a moment.";
const SAY = {
  nobody: 'Nobody here goes by that name: pass for as "@handle", a position somebody holds ("pos-1") or a bot\'s mail name. Without for, the list is yours.',
  next: "That next is no longer good: list again without it.",
};

/** Tex acting for one person: their texts, its check-ins on its own, and their routines. */
const TEX_FOR_ONE = new Set([TEXTS_CLIENT_ID, HEARTBEAT_CLIENT_ID, ROUTINES_CLIENT_ID, NOTE_RUN_CLIENT_ID]);
const LEAVE_SAY = {
  invalid: "leave takes asks (1 to 50 ids from the list) and seen (the at that list answered).",
  why: "why is one line of at most 200 characters.",
  from: "This connection is several bots, or not that one: pass from with the mail name of the bot you are.",
};

/** A time says its own zone, so nobody's nine in the morning is read as another's. */
const OFFSET = /T.*(?:Z|[+-]\d\d:\d\d)$/i;
const LATER_SAY = {
  invalid: 'later takes asks (1 to 50 ids from the list) and until: a time from now to a year on, like "2026-12-25T09:00:00-05:00", or "now" to bring them back. Only a person has a Later list.',
  not_found: "Not all of those wait on them now, so nothing was put off: list again.",
};

/** `later`: the person's own asks put off, or brought back (`workspaceStore/mailRows/later.js`). */
async function putOff(store, reader, { asks, until }) {
  const { handles } = readerOf(store.actor, reader.workspaceId);
  const to = until === "now" ? null : Date.parse(until ?? "");
  // Checked here too: a time that can't be read crosses to the object as null, which would bring them back instead.
  if (to !== null && !(Number.isFinite(to) && OFFSET.test(until))) return toolError(LATER_SAY.invalid);
  const answer = await reader.client.mailRows.later({ asks, until: to, handles, ...reader.judged }).catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return toolError(BUSY);
  return answer.ok === true ? toolText(JSON.stringify({ asks, until: to === null ? null : new Date(to).toISOString() })) : toolError(LATER_SAY[answer.error] ?? BUSY);
}

/** The ask's fields each op takes; any other is refused, so nobody thinks a filter was applied. */
const TAKES = { list: ["for", "next"], leave: ["asks", "seen", "why", "from"], close: ["asks", "reason", "from"], reopen: ["asks", "reason", "from"], later: ["asks", "until"], ...RULE_TAKES };

/**
 * `close` and `reopen`: through the one act every close goes through (`asks/closeAsks.js`) and the one that undoes it
 * (`asks/reopenAsks.js`), which decide who may, tell whoever asked and keep the receipt. A bot's is signed by the bot; a
 * person's own app does it as the person.
 */
async function settleFor(store, session, { op, asks, reason, from }) {
  const helper = store.actor?.helper?.mail;
  const bots = typeof helper === "string" ? [helper] : (await boundBotsOf(store)).map((each) => each.bot);
  const bot = from === undefined ? (bots[0] ?? null) : from;
  if (from === undefined ? bots.length > 1 : !bots.includes(from)) return toolError(LEAVE_SAY.from);
  const driven = op === "close" && bot === null && await connectionAllowed(store, session);
  const done = await (op === "reopen" ? reopenAsks : closeAsks)(store, session, { asks, reason, driven, acting: bot === null ? null : { person: null, bot, power: null, rule: null, ruleName: null } });
  return done.problem === undefined ? toolText(JSON.stringify({ results: done.results })) : toolError(done.problem);
}

/**
 * The other shared workspaces this caller reaches, said when nothing waits on them in this one. A list is one workspace's,
 * and one asked for with no `context` reads the person's own, which has no asks: "whats left" was answered "nothing is
 * waiting on you" while seven asks waited in the workspace they had just been talking about (the Lab, 2026-12-23).
 */
const sharedElsewhere = (store) => (store.contexts ?? []).filter((each) => each.kind === "shared" && each.current !== true).map((each) => each.name);

export async function toolAsks(store, scope, rules, overrides, args, session = null) {
  if (!Object.hasOwn(TAKES, args.op)) return toolError('op is "list", "leave", "close", "reopen", "later", "rules" or "teach".');
  const consent = args.op === "teach" && Object.hasOwn(args, "withdrawals");
  const allowed = consent ? ["on", "withdrawals"] : TAKES[args.op];
  const extra = Object.keys(args).find((key) => key !== "op" && !allowed.includes(key));
  if (extra !== undefined) return toolError(`${args.op} takes ${TAKES[args.op].join(", ")}, not ${extra}.`);
  if (!mailRowsOn(store?.env)) return toolError("Agent Mail's asks are off in this workspace.");
  if (store?.actor?.groupChat === true) return toolError("A group chat has no asks of its own to list.");
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || reader.judged.audience !== "member" || reader.judged.setupRead) return toolError("This connection can't list asks here.");
  if (consent) {
    if (typeof args.on !== "boolean" || (args.on && !args.withdrawals)) return toolError("Use on true with your EA's mail name in withdrawals, or on false to revoke.");
    if (!await personal(store, session, reader)) return toolError("Use your own write connection, separate from any bot.");
    const { grantId, userId } = store.actor;
    if (args.withdrawals === "@connection") {
      const result = await store.objectBots.position("withdrawals", { by: userId, human: true, ref: grantId, as: args.on ? "enable" : "disable" });
      return result?.ok ? toolText(JSON.stringify(result)) : toolError(BUSY);
    }
    const result = await store.objectBots.position("withdrawals", { by: userId, human: true, as: args.on ? "on" : "off", to: args.on ? args.withdrawals : null });
    if (result?.ok) return toolText(JSON.stringify(result));
    if (!result) return toolError(BUSY);
    const reason = new Map([
      ["holder", "Your account holds no human position here."],
      ["assignment", "Check your position handle and chart mail grant."],
      ["card", "Your assistant setting does not resolve to an eligible bot on your person card."],
      ["position", "Your assistant has no matching bot position in this chart."],
      ["reports", "Your assistant holds multiple positions without a unique direct reporting line."],
    ]).get(result.error);
    return toolError(reason ?? "Could not change your preference. Check your current EA's mail name.");
  }
  if (args.op === "close" || args.op === "reopen") return await settleFor(store, session, args);
  if (args.op === "later") return await putOff(store, reader, args);
  const who = { ...readerOf(store.actor, reader.workspaceId), ...reader.judged };
  if (Object.hasOwn(RULE_TAKES, args.op)) return await toolAskRules({ store, scope, rules, overrides, reader, who, onUnread: (unread) => readAgesBehind(store, session, unread) }, args);
  if (args.op === "leave") {
    // The workspace's own rule may ask for a reason (`asks/askPolicy.js`).
    const no = typeof args.why === "string" && args.why.trim() !== "" ? null : (await readAskPolicy(store)).refuse({}, { op: "leave", bot: who.helper ?? null, reason: null });
    if (no !== null) return toolError(no);
    const { op: _op, ...given } = args;
    const app = TEX_FOR_ONE.has(session?.actorClientId) ? "Tex" : (session?.actorClientName ?? undefined);
    const left = await reader.client.asks.leave({ ...given, ...(app === undefined ? {} : { app }), ...who }).catch(() => null);
    if (left === null || reader.settledBehind(left) || left.served !== true) return toolError(BUSY);
    return left.ok === true ? toolText(JSON.stringify({ results: left.results })) : toolError(LEAVE_SAY[left.error] ?? BUSY);
  }
  const answer = await reader.client.asks
    .list({ ...(args.for === undefined ? {} : { for: args.for }), ...(args.next === undefined ? {} : { next: args.next }), ...who })
    .catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return toolError(BUSY);
  if (answer.ok !== true) return toolError(SAY[answer.error] ?? BUSY);
  const { served: _served, behind: _behind, ok: _ok, notes, whose, ...rest } = answer;
  for (const path of Object.values(notes ?? {})) if (typeof path !== "string" || !canSee(path, scope, rules, overrides, store.objectReading?.names)) return toolError(BUSY);
  // Behind the list, the asks this person's rules fit are closed (`asks/ruleRun.js`); each says so in `rule`.
  if (args.for === undefined && whose === session?.actorUserId) await labelOwnRequests(store, session, rest.you);
  runAskRulesBehind(store, session, { person: whose, asks: rest.you });
  const elsewhere = args.for !== undefined || rest.counts.you > 0 ? [] : sharedElsewhere(store);
  return toolText(JSON.stringify({ ...rest, ...(elsewhere.length > 0 ? { elsewhere } : {}) }));
}

async function personal(store, session, reader) {
    if (!reader?.client?.mail?.bound) return false;
    const { grantId, userId } = store.actor ?? {};
    if (!grantId || !userId || !session || !hasScope(session, SCOPE_WRITE) || session.helper || store.actor.helper ||
        session.labSandbox || session.texChatId || TEX_FOR_ONE.has(session.actorClientId) || botOfClient(session.actorClientId) || helperOfClient(session.actorClientId)) return false;
    const binding = await reader.client.mail.bound({ ...reader.judged, grantId }).catch(() => null);
    if (!binding?.served || !Array.isArray(binding.bots) || binding.bots.length || !isPersonConnection(store, { bots: await boundBotsOf(store), helper: store.actor.helper })) return false;
    return true;
}

async function connectionAllowed(store, session) {
  if (!await personal(store, session, objectReader(store.objectReading ?? {}))) return false;
  const answer = await store.objectBots?.position?.("withdrawals", { by: store.actor.userId, human: true, ref: store.actor.grantId, as: "check" });
  return answer?.ok === true && answer.on === true;
}

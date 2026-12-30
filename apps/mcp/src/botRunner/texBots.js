/**
 * Bots on Tex's system (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`): how a message for a bot whose
 * card says `system: tex` reaches Tex, and how such a bot is woken when its own helper finishes. The shapes are the
 * contract's (`texContract/botRun.cjs`). A bot is on Tex by its card's `system:` line.
 *
 * **A message** (`deliver.js` `texFirst`, in the workspace object; `serveTexBotMessage`, in the gateway). The object that heard of it
 * holds no grant and can't read a flag, so it hands the message to this deployment's own `TexBotGate` entrypoint. That
 * mints the run's grant as the runner's gate does (`gate.js` `openForBot`: the bot's person, their own card), binds it
 * as the bot, and hands it to Tex. A bot without `system: tex` never comes here, and with the flag off the message goes
 * on the way it went before.
 *
 * **A finished helper** (`helperAction`, `serveBotWake`). Tex may ask for a grant for a bot nobody has just written to,
 * and holds none to ask with. What proves the ask is a row in that workspace's own object: this helper was started on a
 * live run grant of this bot, whose hash the ask names (`workspaceStore/texHelpers.js`). A row is good for one wake. The grant is then minted for
 * the person who had that run, only while the bot is still theirs.
 *
 * **A lost turn** (`serveBotLost`). Tex never stores a grant, so a restart of its object ends the turns it had going, and
 * it reports them by their grants' hashes. Each hand-over was written down first (`workspaceStore/texGiven.js`), so the
 * object can deliver that message once more, or show a person that a run stopped part way.
 *
 * Whatever is minted here is ended here, by its own hash, unless it was handed over. A refusal says nothing about which
 * bots or workspaces there are. Logs carry ids and reasons: never a token, a hash, a path or a word of mail.
 */

import threads from "../../../../packages/shared/src/texContract/threadV1.cjs";
import { texBotCard } from "./texBotCard.js";
import botRun from "../../../../packages/shared/src/texContract/botRun.cjs";
import { inOwnFolder } from "../privacy/engine.js";
import { editsPinnedContext } from "../context/identity.js";
import { createControlPlane, sha256Hex } from "../controlPlane.js";
import { sessionFacts } from "../http/noteRunDoor.js";
import { attachLinkCalls } from "../http/routing.js";
import { bindBot } from "../mail/boundBot.js";
import { SCOPE_WRITE, hasScope, resolveSession, storeForSession } from "../session.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { toolError, toolText } from "../tools/results.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { callToolForSession } from "../tools/session.js";
import { runnerCard } from "./cards.js";
import { BOX_AT_WORK, askComputers } from "./cloudBackup.js";
import { bindRetried, mailPause, openForBot, pauseManager } from "./gate.js";
import { noticeToPerson } from "./notices.js";
import { call as callMachines } from "../machines/jobCalls.js";
import { readForLogins } from "./computerLogins.js";
import { keyOf } from "./workspaceEnvironments.js";
import { callComputers } from "./machineRun.js";
import { BACKUP_AFTER_MS, awayLongEnough, backupCardOf, cardOnOurModels, cardOnTex, onlyComputerOf, texRunsBots } from "./onTex.js";
import { botOfClient } from "./runClient.js";
import { callRunner, runnerBound } from "./runnerClient.js";

const { TODAYS_PATH, readBotRunAnswer, readBotStatus, readHelperCall, readLostCall, readWakeCall } = botRun;

const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HANDLE = /^@?[a-z0-9][a-z0-9-]{0,39}$/i;
const WORKSPACE = /^[A-Za-z0-9_-]{1,64}$/;
/** A timed wake's plan is the largest thing a message carries. */
const MAX_MESSAGE_BYTES = 32 * 1024;
const MAX_WAKE_BYTES = 1024;
const MAX_LOST_BYTES = 4096;
const RUN = /^[0-9a-f]{64}$/;
/** Tex queues and answers; one that has not by now is told again later. */
const TEX_TIMEOUT_MS = 20_000;
/** A message held for a computer is offered again this often, if nobody says sooner that the computer is back. */
const COMPUTER_LOOK_MS = 15 * 60 * 1000;

function log(fields) {
  try {
    console.log(JSON.stringify({ event: "tex_bots", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}

function dependencies(env, deps) {
  return {
    controlPlane: deps.controlPlane ?? createControlPlane(env),
    openStore: deps.openStore ?? storeForSession,
    resolve: deps.resolve ?? resolveSession,
    findCard: deps.findCard ?? runnerCard,
    attach: deps.attach ?? attachLinkCalls,
    bind: deps.bind ?? bindBot,
    callTool: deps.callTool ?? callToolForSession,
    wait: deps.wait,
    openWorkspace: deps.openWorkspace ?? workspaceClient,
  };
}

/**
 * A run grant for `who`'s bot, checked and bound: `{opened, end}`, or `{why}` with nothing left live. `end` ends this
 * one grant. The card is read again as the bot's person, so what an object said of it is never the last word.
 */
async function openTexBot(env, who, tools) {
  const { controlPlane, bind, wait } = tools;
  const owner = who.owner.replace(/^@/, "").toLowerCase();
  const opened = await openForBot({ workspaceId: who.workspaceId, bot: who.bot, botName: who.botName }, owner, { owner: `@${owner}`, bot: who.bot }, env, tools);
  if (opened.skipped) return { why: "not_opened" };
  const { store, session, card, mine } = opened;
  const end = () => controlPlane.botRunEnd(who.workspaceId, mine).catch(() => null);
  const refuse = async (why) => {
    await end();
    return { why };
  };
  if (!cardOnTex(card)) return refuse("runner");
  if (String(card.props?.paused) === "true") return refuse("paused");
  if (who.userId !== undefined && session.actorUserId !== who.userId) return refuse("not_their_run");
  if (who.path !== undefined && card.path !== who.path) return refuse("another_bot");
  // What this run writes is signed as the bot, not as its person's app.
  const bound = await bindRetried(() => bind(store, { bot: who.bot, name: card.name }), wait);
  if (bound.ok !== true) return refuse("not_bound");
  return { opened, end };
}

/** The JSON body of a POST no longer than `max`, or null. */
async function bodyOf(request, max) {
  if (request.method !== "POST") return null;
  const text = await request.text();
  if (text.length === 0 || text.length > max) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function messageCall(body) {
  if (typeof body?.workspaceId !== "string" || !WORKSPACE.test(body.workspaceId) || typeof body.bot !== "string" || !BOT.test(body.bot)) return null;
  if (typeof body.owner !== "string" || !HANDLE.test(body.owner) || typeof body.message?.type !== "string") return null;
  if (body.again !== undefined && (typeof body.again !== "string" || !RUN.test(body.again))) return null;
  if ([body.wait, body.human, body.backup].some((each) => each !== undefined && each !== true)) return null;
  return body;
}

/** Tex's answer in time, or null for one that threw or is late. */
function inTime(asked, ms) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([asked.catch(() => null), late]).finally(() => clearTimeout(timer));
}

/**
 * One message for one bot → `"taken"`, `"not_taken"` (told again later) or `"today"` (the way it went before). A paused
 * bot's message is taken and waits in its queue, as the runner leaves it. With `wait`, `"wait"` for a bot Tex would run
 * now and has no turn going for: nothing was handed over, and the object keeps the message for the ones that follow.
 * `"held"` for one past its day's limit, with `until`: the object keeps the message till then, and its person was told.
 * `human` marks a person's urgent line, which may start a run past the limit. `"held"` too, with `computerFor` (the
 * bot's person), for a card held to its person's computers while none can take it: nothing was tried, so nothing is lost
 * and nothing can be done twice. `"held"` with neither is one whose person has yet to approve its logins there: their
 * Approve lets it go (`machineRun.js` `serve`). `"cloudflare"` for a card with that backup whose computer has been away for
 * a while (`cloudBackup.js`): the object hands it to the box. `backup` is the object's word that the card may have one, so
 * a message for a run going in the box is looked at too, and joins it. Answers `{answer, until?, computerFor?}`.
 */
export async function giveToTex(call, env, deps = {}) {
  const { workspaceId, bot, message } = call;
  const say = (answer, why = null, until = undefined, more = {}) => {
    log({ op: "message", workspaceId, bot, type: String(message.type).slice(0, 20), answer, ...(why === null ? {} : { why }) });
    // Only the authorized manual wake needs the cause. Leave queued deliveries unchanged.
    const hold = deps.manualWake === true && answer === "held" ? { hold: why } : {};
    return { answer, ...hold, ...(until === undefined ? {} : { until }), ...more };
  };
  // Before anything is minted, and before the person is known: whether Tex runs a bot for anyone at all.
  try {
    if (!(await texRunsBots(env, true))) return say("today", "off");
  } catch {
    return say("not_taken", "unreachable");
  }
  // A box run from before the bot moved reads the bot's mail to its end, and may answer this message itself.
  const boxed = await boxAtWork(env, workspaceId, bot);
  if (boxed && call.backup !== true) return say("not_taken", "box_at_work");
  const tools = dependencies(env, deps);
  const asked = await openTexBot(env, call, tools);
  if (asked.why !== undefined) return say(TODAYS_PATH.includes(asked.why) ? "today" : asked.why === "paused" ? "taken" : "not_taken", asked.why);
  const { opened, end } = asked;
  // The same for a run its computer had going the old way when the bot moved.
  if (!cardOnOurModels(opened.card) && (await computerAtWork(deps.computers ?? callComputers, env, workspaceId, { bot, owner: opened.card.owner }))) {
    await end();
    return say("not_taken", "computer_at_work");
  }
  const only = onlyComputerOf(opened.card);
  if (only !== null) {
    const { actorUserId } = opened.session;
    const machines = deps.machines ?? callMachines;
    const want = { bot: { ownerId: actorUserId, name: bot }, ...only };
    const looked = await askComputers(machines, env, workspaceId, want);
    const now = (deps.now ?? Date.now)();
    const backup = backupCardOf(opened.card) !== null && runnerBound(env);
    if (backup && awayLongEnough(looked, now)) {
      await end();
      return say("cloudflare", "computer_away");
    }
    if (boxed) {
      await end();
      return say("not_taken", "box_at_work");
    }
    const free = freeOf(looked);
    // A turn it would refuse is over with its message read, so what its person has not approved is not started at all.
    const theirs = free === true ? await approvedNow(opened, env, async (asked) => freeOf(await askComputers(machines, env, workspaceId, { ...want, ...asked })), deps) : null;
    if (theirs !== true) {
      await end();
      if (free === null || (free && theirs === null)) return say("not_taken", "computer_unread");
      // One that has just gone quiet is looked at again when its backup would answer.
      const turn = backup && Number.isSafeInteger(looked?.awaySince) ? looked.awaySince + BACKUP_AFTER_MS : Infinity;
      const look = Math.min(now + COMPUTER_LOOK_MS, turn);
      return free ? say("held", "login_approval", look) : say("held", "computer_away", look, { computerFor: actorUserId });
    }
  }
  if (boxed) {
    await end();
    return say("not_taken", "box_at_work");
  }
  if (call.wait === true && (await nothingGoing(env, workspaceId, bot, deps.timeoutMs ?? TEX_TIMEOUT_MS))) {
    await end();
    return say("wait");
  }
  const limits = limitsOf(tools, env, workspaceId, bot, opened);
  const day = await limits.check(call.human === true);
  if (day?.ok !== true) {
    await end();
    return say("not_taken", "spend_unread");
  }
  if (day.over) {
    await limits.tell("bot_limit", day);
    await end();
    return say("held", "bot_limit", day.until);
  }
  // Written down before Tex has it: a turn Tex loses is found again by this grant's hash, and only by it.
  const given = await keepGiven(tools, env, call, opened, call.again);
  if (given === null) {
    await limits.unused();
    await end();
    return say("not_taken", "not_kept");
  }
  let answer = readBotRunAnswer(null);
  try {
    answer = readBotRunAnswer(
      await inTime(
        Promise.resolve().then(() =>
          env.TEXTING.botRun({
            grantToken: opened.grant.accessToken,
            grants: opened.mine.grants,
            ...(editsPinnedContext(opened.session) ? {
              ...(given.privateOwnerMail ? { privateOwnerMail: true } : {}),
              originId: call.again ?? opened.mine.grants[0],
              ...(typeof call.mailOriginId === "string" && /^[A-Za-z0-9-]{1,128}:\d+(~\d+)?$/.test(call.mailOriginId)
                ? { mailOriginId: call.mailOriginId } : {})
            } : {}),
            expiresAt: opened.grant.expiresAt ?? null,
            bot,
            session: sessionFacts(opened.session),
            message,
          }),
        ),
        deps.timeoutMs ?? TEX_TIMEOUT_MS,
      ),
    );
    // Tex's own check met a limit first. Told on this grant, before it ends.
    if (answer.why === "daily_limit" && !answer.taken) await limits.tell(answer.limit, day);
  } finally {
    if (!answer.keeps) await end();
    if (!answer.taken) await Promise.all([given.dropped(), limits.unused()]);
  }
  if (answer.taken) {
    await given.taken(answer.keeps);
    return say("taken");
  }
  if (answer.why === "daily_limit") return say("held", answer.limit ?? "daily_limit", answer.until ?? day.until);
  return say(TODAYS_PATH.includes(answer.why) ? "today" : "not_taken", answer.why ?? "no_answer");
}

/**
 * Whether a message may wait for others: Tex says no turn of this bot is going, or can't say, so nothing is started on
 * a guess. A Tex that can't be asked this at all takes each message as it comes.
 */
async function nothingGoing(env, workspaceId, bot, ms) {
  if (typeof env.TEXTING?.botStatus !== "function") return false;
  return readBotStatus(await inTime(Promise.resolve().then(() => env.TEXTING.botStatus({ workspaceId, bot })), ms)) !== "running";
}

/** Whether the box has a run of this bot going, or can't say. Nothing new starts there for it (`onTex.js` `heldForTex`). */
async function boxAtWork(env, workspaceId, bot) {
  if (!runnerBound(env)) return false;
  const status = await callRunner(env, "/status", { workspaceId, bot });
  return typeof status?.state !== "string" || BOX_AT_WORK.has(status?.state);
}

/** Whether a computer has a run of this bot going that Tex did not start, or can't say. */
async function computerAtWork(ask, env, workspaceId, whose) {
  const answer = await Promise.resolve(ask(env, workspaceId, { action: "status", ...whose })).catch(() => null);
  return answer?.ok !== true || answer.status?.state === "running";
}

/** Whether one of them would take a turn now; null when nobody can say. */
const freeOf = (looked) => (looked === null ? null : looked.machines.length > 0);

/**
 * Whether that computer would take the bot as its card and environment are now (`loginApproval.js`): `free` asks again with
 * the version of both. Null when they can't be read. A computer that needs no approval says the same as before.
 */
async function approvedNow({ card, store, session }, env, free, { readNote = readNoteForGateway } = {}) {
  const read = await readForLogins(card, { store, session, env, readNote }).catch(() => ({ skip: "unread" }));
  return read.skip ? null : await free({ ...(read.environment?.flash ? { dedicated: true, logins: true } : {}), version: read.version, wide: read.wide, environment: keyOf(read.environment) });
}

/**
 * The day's limit for one opened run (`workspaceStore/texLimits.js`): `check` before it starts, `unused` for a run let
 * past the limit that never started, and `tell`, the one place that says a limit was met. Tex tells nobody. Its person
 * hears of the bot's own limit once a day for each bot, and of their own cap once a day in this workspace.
 */
function limitsOf(tools, env, workspaceId, bot, opened) {
  const workspace = tools.openWorkspace(env, workspaceId);
  const ask = async (fields) => await Promise.resolve(workspace?.texLimit({ bot, ...fields })).catch(() => null);
  const { store, session, card, mine } = opened;
  const run = mine.grants[0];
  return {
    check: (human) => ask({ act: "check", run, human }),
    unused: () => ask({ act: "unused", run }),
    async tell(limit, day) {
      const said = await ask({ act: "tell", limit, userId: session.actorUserId });
      if (said?.first !== true) return;
      const owner = mine.owner.replace(/^@/, "");
      const mailed = await (limit === "bot_limit"
        ? mailPause(store, session, card, { workspaceId, bot, spent: day.spentUsd, limitUsd: day.limitUsd, owner, manager: pauseManager(card, owner), totalUsd: day.totalUsd ?? null }, tools)
        : noticeToPerson({ store, session, callTool: tools.callTool }, card, owner, CAP_NOTICE).then((refused) => refused === null)
      ).catch(() => false);
      if (!mailed) await ask({ act: "untold", who: said.who });
      log({ op: "limit", workspaceId, bot, limit, mailed });
    },
  };
}

/** What a bot tells its person when the person's own daily use, and not the bot's limit, is what stopped it. */
const CAP_NOTICE = {
  topic: "Paused: today's use is used up",
  text: "I've paused, because your model use for today is used up. Your other bots that use it wait too. You don't need to do anything if my work can wait: I start again when a new day starts.",
};

/** This hand-over in the workspace's own object, without the message's words, or null when it could not be kept. */
async function keepGiven(tools, env, { workspaceId, bot, message, mailOriginId, mailProof }, opened, again = null) {
  const workspace = tools.openWorkspace(env, workspaceId);
  const run = opened.mine.grants[0];
  const { text: _words, mailProof: _discard, ...facts } = message;
  // texGiven replays these facts after a lost turn on a different grant.
  const { session } = opened;
  if (mailOriginId && editsPinnedContext(session)) {
    facts.mailOriginId = mailOriginId;
    if (session.workspaceKind === "personal" && session.role === "owner" && session.actorUserId &&
        mailProof?.account === session.actorUserId && typeof message.note === "string" &&
        inOwnFolder(message.note, new Set(session.grantedGroups ?? []))) facts.mailProof = mailProof;
  }
  const kept = await workspace?.texGiven({ act: "given", run, bot, owner: opened.mine.owner, again, message: facts }).catch(() => null);
  if (kept?.ok !== true) return null;
  // What Agent Mail shows of the bot (`workspaceStore/texSigns.js`). One that can't be kept never holds up a message.
  return { privateOwnerMail: !!facts.mailProof && kept.privateOwnerMail === true, taken: (keeps) => workspace.texGiven({ act: "taken", run, keeps }).catch(() => null), dropped: () => workspace.texGiven({ act: "dropped", run }).catch(() => null) };
}

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function validNotice(call) {
  const notice = call.threadNotice;
  return call.message.type === "thread_notice" && Object.keys(call.message).length === 1 &&
    Object.keys(call).every(key => ["bot", "owner", "botId", "userId", "workspaceId", "message", "threadNotice"].includes(key)) &&
    [call.userId, call.botId].every(id => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id)) &&
    notice && Object.keys(notice).length === 3 && threads.validRef(notice.thread) && notice.thread.storeId === call.workspaceId &&
    /^[A-Za-z0-9._:~-]+$/.test(notice.thread.id) &&
    [notice.ticket, notice.requestId].every(id => typeof id === "string" && UUID.test(id));
}

// The thread outbox owns retries. No texGiven row: losing this turn must never trigger
// a normal mail wake, even after the bot changes owner or stops running on Tex.
async function deliverNotice(call, env, deps) {
  if (!await texRunsBots(env, true)) return false;
  const { workspaceId, bot, botId, threadNotice } = call;
  const tools = dependencies(env, deps);
  const { opened, end } = await openTexBot(env, call, tools);
  if (!opened) return false;
  const { session, store, grant, mine } = opened;
  let answer = readBotRunAnswer(null);
  let limits;
  try {
    if (!editsPinnedContext(session) || session.onboarding || session.workspaceId !== workspaceId ||
        botOfClient(session.actorClientId) !== bot || session.helper || session.texChatId || !hasScope(session, SCOPE_WRITE)) return false;
    const { card } = await texBotCard(store, session, bot, { readNote: deps.readNote, findCard: tools.findCard });
    if (card?.botId !== botId || card.owner !== mine.owner || !cardOnOurModels(card)) return false;
    limits = limitsOf(tools, env, workspaceId, bot, opened);
    const day = await limits.check(false);
    if (day?.ok !== true || day.over) return false;
    answer = readBotRunAnswer(await inTime(Promise.resolve().then(() => env.TEXTING.botRun({
      grantToken: grant.accessToken, grants: mine.grants, expiresAt: grant.expiresAt ?? null,
      session: sessionFacts(session), bot, threadNotice, originId: threadNotice.ticket, message: { type: "thread_notice" },
    })), deps.timeoutMs ?? TEX_TIMEOUT_MS));
    return answer.taken;
  } finally {
    if (!answer.keeps) await end();
    if (!answer.taken) await limits?.unused();
  }
}

/** `TexBotGate`: a message the workspace object heard of (`deliver.js` `texFirst`) → `{answer, until?}`. */
export async function serveTexBotMessage(request, env, deps = {}) {
  const call = messageCall(await bodyOf(request, MAX_MESSAGE_BYTES * 2));
  if (call === null) return Response.json({ error: "invalid_request" }, { status: 400 });
  if (call.message.type === "thread_notice" || call.threadNotice !== undefined) {
    if (!validNotice(call)) return Response.json({ error: "invalid_request" }, { status: 400 });
    const taken = await deliverNotice(call, env, deps).catch(() => false);
    return Response.json({ answer: taken ? "taken" : "not_taken" });
  }
  return Response.json(await giveToTex(call, env, deps));
}

/**
 * `tex_bot_helper` (`tools/session.js` `callTexAction`): a bot's own run says it started a helper, or that one is over.
 * The bot, its person and the run are the call's own grant, never its arguments.
 */
export async function helperAction(args, session, door = {}, { openWorkspace = workspaceClient } = {}) {
  const call = readHelperCall(args);
  if (call === null) return toolError("tex_bot_helper takes op (started or settled) and helper.");
  const bot = botOfClient(session?.actorClientId);
  const token = typeof door.token === "string" ? door.token : "";
  if (bot === null || token === "" || typeof session.actorUserId !== "string" || !hasScope(session, SCOPE_WRITE)) {
    return toolError("Only a bot's own run on Tex's system can say this.");
  }
  const answer = await openWorkspace(door.env, session.workspaceId)
    ?.texHelper({ act: call.op, bot, helper: call.helper, run: await sha256Hex(token), userId: session.actorUserId })
    .catch(() => null);
  const ok = answer?.ok === true;
  return { ...toolText(ok ? "ok" : "not kept"), structuredContent: { ok } };
}

/** `POST /tex-mcp/bot-wake` on the `TexMcp` binding: a fresh grant for a bot whose own helper finished, or null. */
export async function serveBotWake(request, env, deps = {}) {
  const call = readWakeCall(await bodyOf(request, MAX_WAKE_BYTES));
  if (call === null) return Response.json({ error: "invalid_request" }, { status: 400 });
  const { workspaceId, botId, helper, run } = call;
  const refuse = (why) => {
    log({ op: "wake", workspaceId, answer: "refused", why });
    return Response.json({ grant: null });
  };
  const tools = dependencies(env, deps);
  const kept = await tools.openWorkspace(env, workspaceId)?.texHelper({ act: "find", botId, helper, run }).catch(() => null);
  if (kept?.found !== true) return refuse("not_started");
  const asked = await openTexBot(env, { workspaceId, bot: kept.bot, botName: kept.name, owner: kept.owner, userId: kept.userId, path: kept.path }, tools);
  if (asked.why !== undefined) return refuse(asked.why);
  // Lost in its turn, it is woken once more, to read its own work: which helper finished is Tex's to know.
  const given = await keepGiven(tools, env, { workspaceId, bot: kept.bot, message: { type: "wake", urgent: true } }, asked.opened);
  // One helper, one wake: the row goes before the grant does, so an ask repeated or raced gets nothing.
  const first = given === null ? null : await tools.openWorkspace(env, workspaceId).texHelper({ act: "woken", botId, helper, run, next: asked.opened.mine.grants[0] }).catch(() => null);
  if (first?.ok !== true) {
    await asked.end();
    await given?.dropped();
    return refuse(given === null ? "not_kept" : "woken_before");
  }
  const { grant, mine, session } = asked.opened;
  log({ op: "wake", workspaceId, bot: kept.bot, answer: "granted" });
  return Response.json({ grant: { accessToken: grant.accessToken, expiresAt: grant.expiresAt ?? null, grant: mine.grants[0], workspaceId, bot: kept.bot, session: sessionFacts(session) } });
}

/** A limit met in the middle of a turn, whose own grant is over: its person is told on a fresh one, ended at once. */
async function tellStopped(env, who, limit, tools) {
  const asked = await openTexBot(env, { ...who, botName: who.bot }, tools).catch(() => ({ why: "threw" }));
  if (asked.why !== undefined) return log({ op: "limit", workspaceId: who.workspaceId, bot: who.bot, limit, mailed: false, why: asked.why });
  try {
    const limits = limitsOf(tools, env, who.workspaceId, who.bot, asked.opened);
    const workspace = tools.openWorkspace(env, who.workspaceId);
    const day = await Promise.resolve(workspace?.texLimit({ act: "today", bot: who.bot })).catch(() => null);
    if (day?.ok === true) await limits.tell(limit, day);
  } finally {
    await asked.end();
  }
}

/**
 * `POST /tex-mcp/bot-lost`: turns a restart of Tex's object ended. The object that wrote each hand-over down decides, by
 * the run's hash and the bot's id; one it never wrote is answered like the rest, and nothing is done. A 503 is sent again.
 */
export async function serveBotLost(request, env, deps = {}) {
  const call = readLostCall(await bodyOf(request, MAX_LOST_BYTES));
  if (call === null) return Response.json({ error: "invalid_request" }, { status: 400 });
  const { workspaceId, botId } = call;
  const tools = dependencies(env, deps);
  const { controlPlane } = tools;
  const workspace = tools.openWorkspace(env, workspaceId);
  let received = true;
  const limited = new Map();
  for (const { run, acted, limit, until } of call.lost) {
    const held = await workspace?.texGiven({ act: "whose", botId, run }).catch(() => null);
    if (held?.ok !== true) {
      if (held?.known !== false) received = false;
      log({ op: "lost", workspaceId, answer: held?.known === false ? "unknown" : "unread" });
      continue;
    }
    // Nothing goes on with the old grant once its message is somebody else's to answer.
    await controlPlane.botRunEnd(workspaceId, { owner: held.owner, bot: held.bot, grants: [run] }).catch(() => null);
    const done = await workspace.texGiven({ act: "lost", botId, run, acted, ...(limit === undefined ? {} : { limit, until }) }).catch(() => null);
    if (done?.ok !== true) received = false;
    if (limit !== undefined && done?.ok === true && done.did !== "before") limited.set(limit, held);
    log({ op: "lost", workspaceId, bot: held.bot, acted, answer: done?.ok === true ? done.did : "not_yet" });
  }
  for (const [limit, held] of limited) await tellStopped(env, { workspaceId, bot: held.bot, owner: held.owner }, limit, tools);
  return received ? Response.json({ ok: true }) : Response.json({ error: "not_yet" }, { status: 503 });
}

/**
 * Bots on Tex's system (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`): how a message for a bot whose
 * card says `system: tex` reaches Tex, and how such a bot is woken when its own helper finishes. The shapes are the
 * contract's (`texContract/botRun.cjs`). All of it is behind `bots.on-tex`, on for the bot's own person or not at all.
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

import botRun from "../../../../packages/shared/src/texContract/botRun.cjs";
import { createControlPlane, sha256Hex } from "../controlPlane.js";
import { sessionFacts } from "../http/noteRunDoor.js";
import { attachLinkCalls } from "../http/routing.js";
import { bindBot } from "../mail/boundBot.js";
import { SCOPE_WRITE, hasScope, resolveSession, storeForSession } from "../session.js";
import { toolError, toolText } from "../tools/results.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { runnerCard } from "./cards.js";
import { bindRetried, openForBot } from "./gate.js";
import { cardOnTex, flagOnTex, texRunsBots } from "./onTex.js";
import { callRunner, runnerBound } from "./runnerClient.js";

const { TODAYS_PATH, readBotRunAnswer, readBotStatus, readHelperCall, readLostCall, readWakeCall } = botRun;

const BOT_CLIENT = /^context_bot_runner_([a-z0-9][a-z0-9-]{0,39})$/;
const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HANDLE = /^@?[a-z0-9][a-z0-9-]{0,39}$/i;
const WORKSPACE = /^[A-Za-z0-9_-]{1,64}$/;
/** A timed wake's plan is the largest thing a message carries. */
const MAX_MESSAGE_BYTES = 32 * 1024;
const MAX_WAKE_BYTES = 1024;
const MAX_LOST_BYTES = 4096;
/** The runner's states with a run going (`infra/bot-runner/src/runner.js`). */
const BOX_AT_WORK = new Set(["running", "finishing"]);
const RUN = /^[0-9a-f]{64}$/;
/** Tex queues and answers; one that has not by now is told again later. */
const TEX_TIMEOUT_MS = 20_000;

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
  // The control plane mints only with the flags on for this person, so nothing of today's is touched for anybody else.
  let off = false;
  const minting = Object.create(controlPlane);
  minting.botRunGrant = async (...args) => {
    const answer = await controlPlane.botRunGrant(...args);
    off = answer?.off === true;
    return answer;
  };
  const opened = await openForBot({ workspaceId: who.workspaceId, bot: who.bot, botName: who.botName }, owner, { owner: `@${owner}`, bot: who.bot, onTex: true }, env, { ...tools, controlPlane: minting });
  if (opened.skipped) return { why: off ? "off" : "not_opened" };
  const { store, session, card, mine } = opened;
  const end = () => controlPlane.botRunEnd(who.workspaceId, mine).catch(() => null);
  const refuse = async (why) => {
    await end();
    return { why };
  };
  if (!flagOnTex(session)) return refuse("off");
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
  if (body.wait !== undefined && body.wait !== true) return null;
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
 */
export async function giveToTex(call, env, deps = {}) {
  const { workspaceId, bot, message } = call;
  const say = (answer, why = null) => {
    log({ op: "message", workspaceId, bot, type: String(message.type).slice(0, 20), answer, ...(why === null ? {} : { why }) });
    return answer;
  };
  // Before anything is minted, and before the person is known: whether Tex runs a bot for anyone at all.
  try {
    if (!(await texRunsBots(env, true))) return say("today", "off");
  } catch {
    return say("not_taken", "unreachable");
  }
  // A box run from before the bot moved reads the bot's mail to its end, and may answer this message itself.
  if (await boxAtWork(env, workspaceId, bot)) return say("not_taken", "box_at_work");
  const tools = dependencies(env, deps);
  const asked = await openTexBot(env, call, tools);
  if (asked.why !== undefined) return say(TODAYS_PATH.includes(asked.why) ? "today" : asked.why === "paused" ? "taken" : "not_taken", asked.why);
  const { opened, end } = asked;
  if (call.wait === true && (await nothingGoing(env, workspaceId, bot, deps.timeoutMs ?? TEX_TIMEOUT_MS))) {
    await end();
    return say("wait");
  }
  // Written down before Tex has it: a turn Tex loses is found again by this grant's hash, and only by it.
  const given = await keepGiven(tools, env, call, opened, call.again);
  if (given === null) {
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
            expiresAt: opened.grant.expiresAt ?? null,
            bot,
            session: sessionFacts(opened.session),
            message,
          }),
        ),
        deps.timeoutMs ?? TEX_TIMEOUT_MS,
      ),
    );
  } finally {
    if (!answer.keeps) await end();
    if (!answer.taken) await given.dropped();
  }
  if (answer.taken) return say("taken");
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

/** This hand-over in the workspace's own object, without the message's words, or null when it could not be kept. */
async function keepGiven(tools, env, { workspaceId, bot, message }, opened, again = null) {
  const workspace = tools.openWorkspace(env, workspaceId);
  const run = opened.mine.grants[0];
  const { text: _words, ...facts } = message;
  const kept = await workspace?.texGiven({ act: "given", run, bot, owner: opened.mine.owner, again, message: facts }).catch(() => null);
  if (kept?.ok !== true) return null;
  return { dropped: () => workspace.texGiven({ act: "dropped", run }).catch(() => null) };
}

/** `TexBotGate`: a message the workspace object heard of (`deliver.js` `texFirst`) → `{answer}`. */
export async function serveTexBotMessage(request, env, deps = {}) {
  const call = messageCall(await bodyOf(request, MAX_MESSAGE_BYTES * 2));
  if (call === null) return Response.json({ error: "invalid_request" }, { status: 400 });
  return Response.json({ answer: await giveToTex(call, env, deps) });
}

/**
 * `tex_bot_helper` (`tools/session.js` `callTexAction`): a bot's own run says it started a helper, or that one is over.
 * The bot, its person and the run are the call's own grant, never its arguments.
 */
export async function helperAction(args, session, door = {}, { openWorkspace = workspaceClient } = {}) {
  const call = readHelperCall(args);
  if (call === null) return toolError("tex_bot_helper takes op (started or settled) and helper.");
  const bot = BOT_CLIENT.exec(session?.actorClientId ?? "")?.[1] ?? null;
  const token = typeof door.token === "string" ? door.token : "";
  if (bot === null || token === "" || typeof session.actorUserId !== "string" || !hasScope(session, SCOPE_WRITE) || !flagOnTex(session)) {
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
  const first = given === null ? null : await tools.openWorkspace(env, workspaceId).texHelper({ act: "woken", botId, helper, run }).catch(() => null);
  if (first?.ok !== true) {
    await asked.end();
    await given?.dropped();
    return refuse(given === null ? "not_kept" : "woken_before");
  }
  const { grant, mine, session } = asked.opened;
  log({ op: "wake", workspaceId, bot: kept.bot, answer: "granted" });
  return Response.json({ grant: { accessToken: grant.accessToken, expiresAt: grant.expiresAt ?? null, grant: mine.grants[0], workspaceId, bot: kept.bot, session: sessionFacts(session) } });
}

/**
 * `POST /tex-mcp/bot-lost`: turns a restart of Tex's object ended. The object that wrote each hand-over down decides, by
 * the run's hash and the bot's id; one it never wrote is answered like the rest, and nothing is done. A 503 is sent again.
 */
export async function serveBotLost(request, env, deps = {}) {
  const call = readLostCall(await bodyOf(request, MAX_LOST_BYTES));
  if (call === null) return Response.json({ error: "invalid_request" }, { status: 400 });
  const { workspaceId, botId } = call;
  const { controlPlane, openWorkspace } = dependencies(env, deps);
  const workspace = openWorkspace(env, workspaceId);
  let received = true;
  for (const { run, acted } of call.lost) {
    const held = await workspace?.texGiven({ act: "whose", botId, run }).catch(() => null);
    if (held?.ok !== true) {
      if (held?.known !== false) received = false;
      log({ op: "lost", workspaceId, answer: held?.known === false ? "unknown" : "unread" });
      continue;
    }
    // Nothing goes on with the old grant once its message is somebody else's to answer.
    await controlPlane.botRunEnd(workspaceId, { owner: held.owner, bot: held.bot, grants: [run] }).catch(() => null);
    const done = await workspace.texGiven({ act: "lost", botId, run, acted }).catch(() => null);
    if (done?.ok !== true) received = false;
    log({ op: "lost", workspaceId, bot: held.bot, acted, answer: done?.ok === true ? done.did : "not_yet" });
  }
  return received ? Response.json({ ok: true }) : Response.json({ error: "not_yet" }, { status: 503 });
}

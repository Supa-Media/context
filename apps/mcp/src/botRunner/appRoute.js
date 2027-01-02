/**
 * `POST /app/bots/run`: the bot panel's Run and Spend (`projects/bot-runner`, SUPA-208), for the app's own console
 * session. On for everyone since Dev's launch (2026-12-11); a deployment whose runner is off (`CONTEXT_BOT_RUNNER`) answers
 * every ask `{on: false}` and the panel draws nothing new.
 *
 * - `{op: "status", bot}` → `{on, run: {state, spentUsd, raisedUsd, tokensIn, tokensOut, runsToday, lastRunAt,
 *   lastError, health, workspace: {kept, at}}, key: {saved, billing, ends}}`. `health` is `{ok: true}` or `{ok: false, why, words}`: the
 *   runner's own check (`infra/bot-runner/src/health.js`), `words` one plain sentence for the panel.
 * - `{op: "openrouter-models", bot}` → `{on, models: [{id, name, maker, private, price: {inPerM, outPerM}}]}`: every model OpenRouter
 *   lists that a bot can run on, newest first (`openRouterCatalog.js`). It is the same public list whoever asks.
 * - `{op: "raise", bot}` → `{ok, raisedUsd}`: today's limit goes up by `RAISE_STEP` dollars, until midnight ET.
 * - `{op: "reset", bot}` → `{ok, dropped}`: the bot's kept workspace (its last run's container snapshot) is dropped,
 *   so its next run starts from a fresh container.
 * - `{op: "stop", bot}` → `{ok, stopped, state}`: the run going now is stopped and its container destroyed, so a wedged
 *   run ends now instead of at its 2-hour cap; queued mail then starts the next run. The kept workspace stays.
 * - `{op: "key", bot, billing, secret}` → `{ok, ends}`: the credential sealed in the vault (`credential.js`).
 * - `{op: "login-start", bot}` → `{loginId, url}`: `claude setup-token` started in a short-lived container; the app
 *   opens `url` and the person signs in to Claude.
 * - `{op: "login-finish", bot, loginId, code}` → `{ok, ends}`: the code Claude showed goes to that container, and the
 *   token it prints is sealed in the vault here. Nobody sees it.
 *
 * - `{op: "secret", bot, environment, host, header?, scheme?, secret}` → `{ok, host, header, scheme}`: a network secret
 *   for the environment, sealed in the vault (`networkSecrets.js`); Cloudflare adds it to the run's requests to `host`.
 *   The app's only: an agent's `secret` is refused (`mcpAct.js`).
 * - `{op: "secrets", bot, environment}` → `{secrets: [{environment, host, header, scheme}]}`: never a value.
 * - `{op: "secret-remove", bot, environment, host}` → `{ok, removed}`.
 * - `environment-status`, `environment-login-start`, `environment-login-finish`, `environment-disconnect`: the
 *   environment's own Claude, ChatGPT and Antigravity sign-ins, which its person's bots run on when they have none of their own
 *   (SUPA-300, `environmentSignInAct.js`).
 * - `logins-status`, `logins-approve`, `logins-withdraw`: the person's yes to the bot's logins on their computer (`loginApproval.js`).
 * - `move`, `work`, `work-act`: which system runs the bot, and its work list on Tex (SUPA-367, `texSide.js`).
 *
 * In a person's own personal workspace, `bot: "tex"` names their own Tex for the environment sign-in ops alone
 * (`texBotCard.js` `personPlace`), so a person with no bot can sign an environment in.
 *
 * A bot whose card says `runs_on: computer` (docs/decisions/app-and-console/computers.md) answers `status`, `wake` and
 * `stop` from its workspace object instead of the runner (`computerAct` below): `status` adds `computer: {id, name} |
 * null` (the computer its run is on), `chosen: {id, name | null} | null` (the one its card names, `any` with no name) and `waiting: {since, reason?} | null` ("Waiting for a computer"), and `stop`
 * cancels the run on that computer. It has no spend to raise and no kept workspace to reset.
 *
 * Only the bot's own person changes anything. Anyone in the workspace who may see its card reads its `status` and
 * `live`, without its sign-ins or its computer's name (`teamRead.js`; Dev, 2026-12-27); every other op is refused. A bot with no card yet may have its
 * credential saved (Add a bot signs in before it creates the card), and only its own person's entry is ever opened.
 * The run settings themselves (runs on, harness, model, billing, plan, daily limit) are card lines, written as any
 * card line is, so an agent sets them the same way.
 */

import { createGoogleBot } from "./antigravity.js";
import { isSwitchAsk, validSwitchAsk, switchAct } from "./switch.js";
import { environmentSignInAct, isEnvironmentSignInAsk, validEnvironmentSignInAsk } from "./environmentSignInAct.js";
import { isGoogle as isGoogleAsk } from "./antigravity.js";
import { adminAssistantOf } from "../approvals/assistantAdmin.js";
import { helperCounts } from "../../../../packages/shared/src/botRunErrors.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { objectReader } from "../store/objectLookup.js";
import { unifiedInbox } from "./unified.js";
import { speakerOf } from "../tools/notes/botCards.js";
import { botCardOf } from "../tools/notes/botBind.js";
import { humanMailUrgentOn } from "../tools/notes/urgentMail.js";
import { botsOffHere } from "./botsOff.js";
import { runnerCard } from "./cards.js";
import { environmentKeyFacts, saveEnvironmentOpenRouter } from "./environmentOpenRouter.js";
import { credentialFacts, saveCredential } from "./credential.js";
import { listNetworkSecrets, removeNetworkSecret, saveNetworkSecret } from "./networkSecrets.js";
import { isLoginsAsk, loginsAct, validLoginsAsk } from "./loginApproval.js";
import { cardOnTex } from "./onTex.js";
import { readCatalog } from "./openRouterCatalog.js";
import { callRunner, runnerBound } from "./runnerClient.js";
import { forTeam, isTeamRead, teamSees } from "./teamRead.js";
import { callComputers, computersOn } from "./machineRun.js";
import { giveToTex } from "./texBots.js";
import { personPlace } from "./texBotCard.js";
import { isTexSideAsk, texSideAct, validTexSideAsk } from "./texSide.js";
import { workspaceClient } from "../workspaceStore/api.js";

const { BILLINGS, CLAUDE_SIGN_IN, RAISE_STEP } = botRunner;

export const BOT_RUN_PATH = "/app/bots/run";
/** Whether this deployment runs bots: its switch on and the runner bound (never a preview). */
export function runnerOn(env) {
  return env?.CONTEXT_BOT_RUNNER === "on" && runnerBound(env);
}

const MAX_BODY_BYTES = 4096;
const MANUAL_OPS = new Set(["wake", "restart", "urgent"]);
const OPS = new Set([...MANUAL_OPS, "chat", "openrouter-models", "status", "live", "raise", "reset", "stop", "key", "login-start", "login-finish", "secret", "secrets", "secret-remove"]);
const ENVIRONMENT_OPS = new Set(["secret", "secrets", "secret-remove"]);
const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LOGIN_ID = /^[a-z0-9]{8,64}$/;
const CODE = /^[\x21-\x7e]{4,512}$/;
const WRITES = new Set([...MANUAL_OPS, "chat", "raise", "reset", "stop", "key", "login-start", "login-finish", "secret", "secret-remove"]);
const ENVIRONMENT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HOST = /^[A-Za-z0-9.*-]{1,253}$/;


/** The ask, or null for anything malformed: unknown keys are refused. */
export async function runAskOf(request) {
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BODY_BYTES) return null;
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  return askOfBody(body);
}

/** The ask from a parsed body (the app's POST or the MCP door's `bot_run`), or null for anything malformed. */
export function askOfBody(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  // Before a harness switch's check: these carry `harness` too.
  if (isEnvironmentSignInAsk(body)) return typeof body.bot === "string" && BOT.test(body.bot) && validEnvironmentSignInAsk(body) ? body : null;
  if (isTexSideAsk(body)) return typeof body.bot === "string" && BOT.test(body.bot) && validTexSideAsk(body) ? body : null;
  if (isLoginsAsk(body)) return typeof body.bot === "string" && BOT.test(body.bot) && validLoginsAsk(body) ? body : null;
  if (isSwitchAsk(body)) return typeof body.bot === "string" && BOT.test(body.bot) && validSwitchAsk(body) ? body : null;
  const allowed = new Set(["op", "bot", "billing", "secret", "loginId", "code", "environment", "host", "header", "scheme"]);
  if (Object.keys(body).some((key) => !allowed.has(key))) return null;
  if (!OPS.has(body.op) || typeof body.bot !== "string" || !BOT.test(body.bot)) return null;
  if ((MANUAL_OPS.has(body.op) || body.op === "chat" || body.op === "openrouter-models") && Object.keys(body).length !== 2) return null;
  if (body.op === "key" && (!BILLINGS.includes(body.billing) || typeof body.secret !== "string")) return null;
  if (body.op === "key" && body.environment !== undefined &&
      (body.billing !== "openrouter-key" || typeof body.environment !== "string" || !ENVIRONMENT.test(body.environment))) return null;
  if (ENVIRONMENT_OPS.has(body.op) && (typeof body.environment !== "string" || !ENVIRONMENT.test(body.environment))) return null;
  if ((body.op === "secret" || body.op === "secret-remove") && (typeof body.host !== "string" || !HOST.test(body.host))) return null;
  if (body.op === "secret" && (typeof body.secret !== "string" || !["undefined", "string"].includes(typeof body.header) || !["undefined", "string"].includes(typeof body.scheme))) return null;
  if (body.op === "login-finish" && (typeof body.loginId !== "string" || !LOGIN_ID.test(body.loginId) || typeof body.code !== "string" || !CODE.test(body.code.trim()))) return null;
  return body;
}

const NOTHING_KEPT = { kept: false, at: null };
const idle = { state: "off", spentUsd: 0, raisedUsd: 0, tokensIn: 0, tokensOut: 0, runsToday: 0, lastRunAt: null, lastError: null, health: { ok: true }, workspace: NOTHING_KEPT };

/** The runner's health, bounded: `{ok: true}` unless it says plainly that it is not. */
function healthOf(health) {
  if (health === null || typeof health !== "object" || health.ok !== false) return { ok: true };
  const why = typeof health.why === "string" && /^[a-z -]{1,20}$/.test(health.why) ? health.why : "unknown";
  const words = typeof health.words === "string" && health.words.trim() !== "" ? health.words.slice(0, 300) : "It needs a look: open its panel.";
  return { ok: false, why, words };
}

/** Whether the bot's workspace is kept between runs, and since when: nothing else the runner says about it. */
function workspaceOf(value) {
  if (value === null || typeof value !== "object" || value.kept !== true) return NOTHING_KEPT;
  return { kept: true, at: Number.isFinite(value.at) ? value.at : null };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const USAGE_WORD = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,81}$/;

/** The runner's kept days (`infra/bot-runner/src/usage.js`): counts, model ids and a sign-in's label and slot only. */
function usageDaysOf(value) {
  if (value === null || typeof value !== "object") return null;
  const count = (n) => (Number.isFinite(n) && n >= 0 ? n : 0);
  const word = (text) => (typeof text === "string" && USAGE_WORD.test(text) ? text : null);
  const days = Object.keys(value).filter((day) => DAY.test(day) && Array.isArray(value[day])).sort().slice(-14);
  return Object.fromEntries(days.map((day) => [day, value[day].slice(0, 24).map((row) => {
    const [fresh, cacheWrite, cacheRead] = [count(row?.fresh), count(row?.cacheWrite), count(row?.cacheRead)];
    const input = fresh + cacheWrite + cacheRead;
    return { account: word(row?.account), slot: word(row?.slot), model: word(row?.model), runs: count(row?.runs), fresh, cacheWrite, cacheRead, output: count(row?.output),
      hitRate: input === 0 ? null : Math.round((cacheRead / input) * 1000) / 1000, usd: count(row?.usd) };
  })]));
}

const BUSY_LIMIT = "Today's limit couldn't be raised. Try again in a minute.";
/** The day of a bot on Tex's system, which the box does not count (`workspaceStore/texLimits.js`). */
const texRunOf = ({ unread: _unread, ...run }, day) => ({ ...run, spentUsd: day.spentUsd, raisedUsd: day.raisedUsd, ...(day.over ? { state: "paused" } : {}) });

function runOf(answer) {
  // Said, so no page shows $0 spent for a day nobody could read.
  if (answer === null || typeof answer !== "object" || typeof answer.state !== "string") return { ...idle, unread: true };
  const number = (value) => (Number.isFinite(value) ? value : 0);
  // Counts only: why each helper failed (its stderr tail) belongs in the run log and the session note, not the status.
  // eslint-disable-next-line no-unused-vars
  const { failures: _failures, ...helpers } = helperCounts(answer.helpers) ?? {};
  const usageDays = usageDaysOf(answer.usageDays);
  return {
    state: ["idle", "waiting", "running", "paused"].includes(answer.state) ? answer.state : "off",
    spentUsd: number(answer.spentUsd),
    raisedUsd: number(answer.raisedUsd),
    tokensIn: number(answer.tokensIn),
    tokensOut: number(answer.tokensOut),
    runsToday: number(answer.runsToday),
    lastRunAt: Number.isFinite(answer.lastRunAt) ? answer.lastRunAt : null,
    lastError: typeof answer.lastError === "string" ? answer.lastError.slice(0, 200) : null,
    health: healthOf(answer.health),
    workspace: workspaceOf(answer.workspace),
    ...(usageDays !== null ? { usageDays } : {}),
    ...(helpers.limit !== undefined ? {helpers:{...helpers, startedAt:number(answer.helpers.startedAt), observedAt:number(answer.helpers.observedAt)}} : {}),
  };
}

/** Serves the panel for `session` on `store`; `store.actor` is the session's person (`http/route.js`). */
export async function handleBotRun(request, store, session, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);
  const ask = await runAskOf(request);
  if (ask === null) return json({ error: "invalid_request" }, 400);
  const [body, status] = await runAct(ask, store, session, env, { consoleDoor: true });
  return json(body, status);
}

const NO_KEY = { saved: false, billing: null, ends: null };

/** `status` or `live` of somebody else's bot: the runner or the computer is asked as for its person, and no vault is opened. */
async function readAct(ask, store, session, env, card, { consoleDoor, computers, openWorkspace, cloudOn }) {
  const { workspaceId } = store.actor;
  const where = { workspaceId, bot: ask.bot };
  log({ op: ask.op, workspaceId, bot: ask.bot, theirs: true });
  if (botRunner.runsOnComputer(card.props) && computersOn(env)) {
    return computerAct(ask, store, session, card, { person: false, consoleDoor, workspaceId, computers: (fields) => computers(env, workspaceId, fields), keyOf: async () => NO_KEY });
  }
  if (!cloudOn) return ok({ on: false });
  return ask.op === "live" ? liveAct(env, where) : ok({ on: true, run: await runNow(env, where, card, openWorkspace), key: NO_KEY });
}

/**
 * OpenRouter's models for a picker: which companies serve one is the run's to read, not a choice to make here. One it
 * lists no price for (a router, say) is left out: a daily limit couldn't count it, so it would never run.
 */
async function modelsAct(catalog) {
  const models = await catalog().catch(() => null);
  if (models === null) console.log(JSON.stringify({ event: "openrouter_unread", op: "openrouter-models" }));
  if (models === null) return refused("Models didn’t load. Try again.");
  return ok({ on: true, models: models.filter((each) => each.price !== null).map(({ id, name, maker, private: isPrivate, price }) => ({ id, name, maker, private: isPrivate, price: { inPerM: price.inPerM, outPerM: price.outPerM } })) });
}

async function liveAct(env, where) {
  const answer = await callRunner(env, "/live", where, { timeoutMs: 15_000 });
  return answer === null ? refused("The runner couldn't be reached. Try again.") : ok({ on: true, live: answer });
}

/** What the runner says of today, with the day Tex counts for a bot on its system. */
async function runNow(env, where, card, openWorkspace, asked = callRunner(env, "/status", where)) {
  const [run, day] = await Promise.all([asked, cardOnTex(card) ? Promise.resolve(openWorkspace(env, where.workspaceId)?.texLimit({ act: "today", bot: where.bot })).catch(() => null) : null]);
  if (day?.ok === true) return texRunOf(runOf(run), day);
  // The runner counts none of what a bot on Tex spends, so without Tex's day there is no number to give.
  return cardOnTex(card) ? { ...runOf(run), spentUsd: 0, unread: true } : runOf(run);
}

const refused = (message) => [{ error: "refused", message }, 409];
const ok = (body) => [body, 200];

/** What a caller is told when its bot's card, or who the connection speaks as, could not be read: never "not yours". */
export const BUSY = "This workspace is busy, so whose bot this is couldn't be checked. Try again in a few seconds.";

/** A wake spends the owner's budget. An empty bot list from a failed lookup
 * cannot prove a grant is unbound, so check the authoritative bindings directly. */
export async function unboundOwner(store, session, card) {
  return (await ownerConnection(store, session, card)) === "owner";
}

/**
 * `"owner"` for the owner's own connection, `"bot"` for one bound as a bot, `"unread"` where the bindings could not be
 * read (nothing is allowed on it, and the caller is told to try again), else `"other"`.
 */
async function ownerConnection(store, session, card) {
  const actor = store?.actor;
  if (!actor || !session || card?.mine !== true || actor.helper || session.helper || actor.groupChat || session.texChatId) return "other";
  if (!hasScope(session, SCOPE_READ) || !hasScope(session, SCOPE_WRITE)) return "other";
  const { actorClientId, actorUserId, workspaceId, grantId } = session;
  if (![actorClientId, actorUserId, workspaceId, grantId].every((id) => typeof id === "string" && id.trim() !== "")) return "other";
  if (actor.clientId !== actorClientId || actor.userId !== actorUserId || actor.grantId !== grantId || actor.workspaceId !== workspaceId) return "other";
  if (actorClientId.startsWith("context_bot_runner_") || actorClientId.startsWith("context_tex") || session.seatRun || session.labSandbox) return "other";
  try {
    const reader = objectReader(store.objectReading ?? {});
    if (reader === null) return "unread";
    if (reader.workspaceId !== workspaceId || reader.judged.audience !== "member") return "other";
    const answer = await reader.client.mail.bound({ ...reader.judged, grantId });
    if (answer?.served !== true || !Array.isArray(answer.bots)) return "unread";
    if (answer.bots.length !== 0) return "bot";
    return "owner";
  } catch {
    return "unread";
  }
}

/** The switch ops an Executive assistant holding `admin` takes for its person: test a model, then switch to it. */
const ASSISTANT_SWITCH_OPS = new Set(["models", "test", "switch", "status", "live", "wake", "restart", "logins-status", "logins-approve", "logins-withdraw"]);

/** MCP only. An explicit admin delegation covers other bots, never the caller itself. */
async function operator(ask, store, session, card) {
  const who = await ownerConnection(store, session, card);
  if (who === "bot" && await assistantMaySwitch(ask, store, session, card)) return "admin";
  return who;
}

/**
 * Whether a bot-bound connection of the bot's own person may test and switch how that bot runs, as their Executive
 * assistant holding `admin` on the org chart (`approvals/assistantAdmin.js`; Dev2, 2026-12-16). Never its own
 * bot, never a sign-in, disconnect or Google step (those stay the person's), and logged as who acted for whom.
 */
/**
 * A sign-in step for Codex, Antigravity or Claude: starting it, finishing or polling it, or cancelling it. Never a
 * harness switch, a model choice, a test or a disconnect.
 */
export function isSignInAsk(ask) {
  if (ask === null || typeof ask !== "object") return false;
  if (!["login-start", "login-finish", "login-cancel", "device-check"].includes(ask.op) && !(ask.op === "status" && ask.loginId !== undefined)) return false;
  return ask.harness === undefined || ["codex", "antigravity"].includes(ask.harness);
}

export async function assistantMaySwitch(ask, store, session, card) {
  if (card?.mine !== true || isGoogleAsk(ask) || !ASSISTANT_SWITCH_OPS.has(ask.op) || (ask.op === "status" && ask.loginId !== undefined)) return false;
  const acting = await adminAssistantOf(store, session);
  if (acting === null || acting.bots.includes(ask.bot)) return false;
  try {
    console.log(JSON.stringify({ event: "bot_run_assistant", op: ask.op, bot: ask.bot, workspaceId: session.workspaceId, grantId: session.grantId, account: session.actorUserId, assistant: acting.assistant.actor, position: acting.assistant.id, for: acting.person.id, power: "admin" }));
  } catch {
    // Logging never breaks the answer.
  }
  return true;
}

/** What a person may still do while Bots is off: stop a run, and take back what a bot could use. */
const TAKES_BACK = new Set(["stop", "logins-withdraw", "disconnect", "environment-disconnect", "secret-remove"]);
const takesBack = (ask) => TAKES_BACK.has(ask.op) || (ask.op === "work-act" && ask.do === "stop") || (ask.op === "environment-openrouter-share" && ask.allow === false);
/** A person's sign-ins for their own Tex, which is no bot of this app. */
const ownTex = (ask) => ask.bot === "tex" && isEnvironmentSignInAsk(ask);

/**
 * One ask, for the app's route and the MCP door alike (agent-first: what the panel does, an agent does): `[body,
 * status]`. `store.actor` is the session's person.
 */
export async function runAct(ask, store, session, env, { consoleDoor = false, computers = callComputers, openWorkspace = workspaceClient, catalog = readCatalog, wakeTex = giveToTex } = {}) {
  const person = consoleDoor && session?.actorClientId === "context_console";
  if ((ask.op === "urgent" || ask.op === "chat" || (consoleDoor && ask.op === "wake")) && !person) return [{ error: "forbidden" }, 403];
  if (!hasScope(session, SCOPE_READ)) return [{ error: "forbidden" }, 403];
  if (!takesBack(ask) && !ownTex(ask) && (await botsOffHere(store))) return ok({ on: false, off: true });
  if (ask.op === "chat") return chatTicket(ask, store, session, env);
  if (isTexSideAsk(ask)) return texSideAct(ask, store, session, env, { busy: BUSY, asker: async (mine) => (person ? "owner" : consoleDoor ? "other" : await ownerConnection(store, session, mine)) });
  const cloudOn = runnerOn(env);
  if (!cloudOn && !computersOn(env)) return ok({ on: false });
  if (WRITES.has(ask.op) && !hasScope(session, SCOPE_WRITE)) return [{ error: "forbidden" }, 403];
  if (ask.op === "openrouter-models") return modelsAct(catalog);
  const workspaceId = store?.actor?.workspaceId;
  // The one ownership check, for every op. A card that could not be read is neither "no such bot" nor "not yours".
  let card = await runnerCard(store, ask.bot).catch(() => undefined);
  if (card === null && ask.bot === "tex" && isEnvironmentSignInAsk(ask)) card = await personPlace(store, session).catch(() => undefined);
  // Taking a bot's logins back needs no card: it ends only the asking person's own yes, so an unread one never keeps it.
  if (card === undefined && ask.op !== "logins-withdraw") {
    log({ op: ask.op, workspaceId, bot: ask.bot, refused: "card_unread" });
    return refused(BUSY);
  }
  card ??= null;
  // A card this reader may not see is no bot at all to a read, so its name can't be guessed.
  if (card !== null && !card.mine && isTeamRead(ask) && !(await teamSees(store, session, card))) card = null;
  const theirs = card !== null && !card.mine;
  if (theirs && !isTeamRead(ask)) return refused("Only the bot's own person changes how it runs.");
  if (theirs) return forTeam(await readAct(ask, store, session, env, card, { consoleDoor, computers, openWorkspace, cloudOn }));
  const where = { workspaceId, bot: ask.bot };
  const name = card?.name ?? ask.bot;
  log({ op: ask.op, workspaceId, bot: ask.bot });
  if (ask.op === "restart" && consoleDoor && !person) return [{ error: "forbidden" }, 403];
  if (isLoginsAsk(ask)) {
    const identity = consoleDoor ? null : await operator(ask, store, session, card);
    const mcpOwner = identity === "owner" || identity === "admin";
    if (!consoleDoor && !mcpOwner) return [{ error: "forbidden" }, 403];
    if (ask.op !== "logins-status" && !hasScope(session, SCOPE_WRITE)) return [{ error: "forbidden" }, 403];
    return loginsAct(ask, store, session, env, card, { person, mcpOwner, mcpPerson: identity === "owner", computers: (fields) => computers(env, workspaceId, fields) });
  }
  if (ask.op === "restart" && cardOnTex(card)) return refused("Restart a Tex thread with work-act and its thread id.");
  // A bot on a lent computer: its run is in its workspace object, not the runner Worker.
  if (card !== null && botRunner.runsOnComputer(card.props) && computersOn(env) && COMPUTER_OPS.has(ask.op) && !(ask.op === "wake" && cardOnTex(card))) {
    return computerAct(ask, store, session, card, { person, consoleDoor, workspaceId, keyOf: () => keyForCard(store, session, env, card, ask.bot), computers: (fields) => computers(env, workspaceId, fields) });
  }
  if (!cloudOn) return ok({ on: false });

  if (ask.op==="create" && ask.harness==="antigravity") {
    if (card || !validSwitchAsk(ask) || !hasScope(session,SCOPE_WRITE) || (!person && (consoleDoor || !await unboundOwner(store,session,{mine:true})))) return refused("Use an unbound owner connection and a new bot name.");
    return createGoogleBot(ask,store,session);
  }
  if (isEnvironmentSignInAsk(ask)) {
    if (!validEnvironmentSignInAsk(ask)) return [{ error: "invalid_request" }, 400];
    if (ask.op !== "environment-status" && !hasScope(session, SCOPE_WRITE)) return [{ error: "forbidden" }, 403];
    // As a bot's own: any of the person's own bots may run the sign-in steps; a disconnect is the person's alone,
    // in the app or on an owner connection no bot is bound to.
    if (ask.op !== "environment-status" && consoleDoor && !person) return [{ error: "forbidden" }, 403];
    if (["environment-disconnect", "environment-openrouter-share"].includes(ask.op) && !person && (consoleDoor || !(await unboundOwner(store, session, card)))) return [{ error: "forbidden" }, 403];
    return environmentSignInAct(ask, store, session, env, card).catch(() => refused("Couldn't check the environment's sign-in. Try again."));
  }
  if (isSwitchAsk(ask)) {
    if (!validSwitchAsk(ask) || !hasScope(session,SCOPE_WRITE)) return [{error:"forbidden"},403];
    // Any of the owner's bots may sign a bot in to Codex, Antigravity or Claude (Seyi, 2026-12-18: "any bot should be
    // able to do the sign in"). Only sign-in steps: switching harness, models, tests and disconnects stay owner-only.
    const botSignIn = isSignInAsk(ask) && card?.mine === true && !consoleDoor;
    if (!person && !botSignIn && (consoleDoor || (!await unboundOwner(store,session,card) && !await assistantMaySwitch(ask,store,session,card)))) return [{error:"forbidden"},403];
    return switchAct(ask,store,session,env,card,person).catch(()=>refused("Couldn't check the connection. Reopen Setup and try again."));
  }

  // Manual delivery requires a managed bot and a verified operator.
  const boxed = card !== null && botRunner.runsOnCloudflare(card.props) && unifiedInbox(env, session.workspaceSlug);
  const managed = boxed || (card !== null && cardOnTex(card));
  const asker = !managed || !(MANUAL_OPS.has(ask.op) || ask.op === "status") || !hasScope(session, SCOPE_WRITE) ? "other"
    : person ? "owner" : consoleDoor ? "other" : await operator(ask, store, session, card);
  const manual = asker === "owner" || asker === "admin";
  if (MANUAL_OPS.has(ask.op)) {
    if (card === null) return refused("Add the bot first.");
    if (!managed) return refused("Wake is only for a bot Context runs, and this one runs elsewhere.");
    if (!manual) log({ op: ask.op, workspaceId, bot: ask.bot, refused: asker });
    if (asker === "unread") return refused(BUSY);
    if (asker === "bot") return refused("This connection is signed in as a bot, and only the owner or their delegated admin can wake one.");
    if (!manual) return refused("Only the owner's own connection can wake a bot.");
    if (ask.op === "restart") {
      const stop = await callRunner(env, "/stop", where);
      if (stop?.ok !== true) return refused("Could not stop the runner. No wake sent.");
    }
    if (ask.op === "urgent") {
      // Stage one interrupt against this person's own mail note. The ordinary
      // note write still enforces clearance and checks the current revision.
      const sender = speakerOf(store).toLowerCase();
      if (!sender || !card.path.endsWith("/about.md")) return refused("Reopen the bot and try again.");
      const slug = sender.replace(/^@/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      const path = card.path.slice(0, -"/about.md".length) + "/mail/" + slug + ".md";
      const at = new Date().toISOString();
      const result = await store.objectMail?.urgent?.(path, { sender, to: ask.bot, at, human: true });
      return result?.ok === true ? ok({ ok: true, sender, at, path }) : refused("Urgent mail is unavailable. Try again.");
    }
    if (cardOnTex(card)) {
      const { answer: said, hold } = await wakeTex({ ...where, owner: card.owner, botName: name, message: { type: "wake", urgent: true } }, env, { manualWake: true });
      if (said === "taken") return ok({ ok: true });
      if (said === "held") {
        if (hold === "computer_away") return refused("No eligible computer is available. Check the computer and try again.");
        if (hold === "login_approval") return refused("Check this bot's login approval for the computer, then try again.");
        if (["bot_limit", "daily_cap", "daily_limit"].includes(hold)) return refused("A daily limit was reached. Check usage or wait for the next reset.");
        return refused("The bot couldn't start. Try again.");
      }
      if (said !== "today" || !boxed) return refused("The bot couldn't be reached. Try again.");
    }
    const answer = await callRunner(env, "/deliver", {
      ...where, owner: card.owner, botName: name, batchMinutes: botRunner.runSettings(card.props).batchMinutes,
      urgent: true, item: { type: "wake", unified: "1", urgency: "urgent", version: crypto.randomUUID() },
    });
    if (ask.op === "restart" && answer?.ok !== true) return refused("Stop succeeded but wake failed. Try wake again.");
    return answer?.ok === true ? ok({ ok: true }) : refused("The runner couldn't be reached. Try again.");
  }
  if (ask.op === "live") {
    if (card === null) return ok({ on: true, live: { running: false, state: "idle", lastRunAt: null, elapsedMs: null, queueLength: 0, active: null } });
    return liveAct(env, where);
  }
  if (ask.op === "status") {
    if (card === null) return ok({ on: true, run: { ...idle, unread: true }, key: NO_KEY });
    const asked = callRunner(env, "/status", where);
    const [run, now, key] = await Promise.all([asked, runNow(env, where, card, openWorkspace, asked), keyForCard(store, session, env, card, ask.bot)]);
    return ok({ on: true, run: now, key, ...(manual ? {current:botRunner.runSettings(card.props),active:run?.active??null} : {}), ...(manual ? { manual: true } : {}) });
  }
  if (ask.op === "raise") {
    if (card === null) return refused("Add the bot first.");
    if (cardOnTex(card)) {
      const raised = await openWorkspace(env, workspaceId)?.texLimit({ act: "raise", bot: ask.bot, usd: RAISE_STEP }).catch(() => null);
      return raised?.ok === true ? ok({ ok: true, raisedUsd: raised.raisedUsd }) : refused(BUSY_LIMIT);
    }
    const answer = await callRunner(env, "/raise", { ...where, usd: RAISE_STEP });
    if (answer === null || !Number.isFinite(answer.raisedUsd)) return refused("The runner couldn't be reached. Try again in a minute.");
    return ok({ ok: true, raisedUsd: answer.raisedUsd });
  }
  if (ask.op === "reset") {
    if (card === null) return refused("Add the bot first.");
    const answer = await callRunner(env, "/reset", where);
    if (answer === null || answer.ok !== true) return refused("The runner couldn't be reached. Try again in a minute.");
    return ok({ ok: true, dropped: answer.dropped === true });
  }
  if (ask.op === "stop") {
    if (card === null) return refused("Add the bot first.");
    const answer = await callRunner(env, "/stop", where);
    if (answer === null || answer.ok !== true) return refused("The runner couldn't be reached. Try again in a minute.");
    return ok({ ok: true, stopped: answer.stopped === true, state: typeof answer.state === "string" ? answer.state.slice(0, 20) : null });
  }
  if (ask.op === "key" && ask.environment !== undefined) {
    if (!person || !card?.mine || ask.billing !== "openrouter-key") return [{ error: "forbidden" }, 403];
    const saved = await saveEnvironmentOpenRouter(store, session, env, card, ask).catch(() => null);
    return saved?.ok === true ? ok({ ok: true }) : refused(saved?.error ?? BUSY);
  }
  if (ask.op === "key") {
    const saved = await saveCredential(store, { bot: ask.bot, name, billing: ask.billing, secret: ask.secret }).catch(() => ({ error: "The vault couldn't be reached. Try again." }));
    if (saved.error) return refused(saved.error);
    await tellSignedIn(env, where);
    return ok({ ok: true, ends: saved.ends });
  }
  if (ask.op === "secrets") return ok({ secrets: await listNetworkSecrets(store, ask.environment) });
  if (ask.op === "secret") {
    const saved = await saveNetworkSecret(store, { environment: ask.environment, host: ask.host, header: ask.header, scheme: ask.scheme, value: ask.secret }).catch(() => ({ error: "The vault couldn't be reached. Try again." }));
    return saved.error ? refused(saved.error) : ok(saved);
  }
  if (ask.op === "secret-remove") {
    const removed = await removeNetworkSecret(store, { environment: ask.environment, host: ask.host }).catch(() => null);
    return removed === null ? refused("The vault couldn't be reached. Try again.") : ok(removed);
  }
  if (ask.op === "login-start") {
    const answer = await callRunner(env, "/login/start", where, { timeoutMs: 90_000 });
    if (answer === null || typeof answer.url !== "string" || typeof answer.loginId !== "string") {
      return refused(typeof answer?.error === "string" ? answer.error : "Claude's sign-in couldn't be started. Try again, or paste a token from claude setup-token.");
    }
    return ok({ loginId: answer.loginId, url: answer.url });
  }
  // login-finish
  const answer = await callRunner(env, "/login/finish", { ...where, loginId: ask.loginId, code: ask.code.trim() }, { timeoutMs: 90_000 });
  if (answer === null || typeof answer.token !== "string") {
    return refused(typeof answer?.error === "string" ? answer.error : "That code didn't work. Start the sign-in again.");
  }
  const saved = await saveCredential(store, { bot: ask.bot, name, billing: CLAUDE_SIGN_IN, secret: answer.token }).catch(() => ({ error: "The vault couldn't be reached. Sign in again." }));
  if (saved.error) return refused(saved.error);
  await tellSignedIn(env, where);
  return ok({ ok: true, ends: saved.ends });
}

/** What a computer bot's panel asks of its workspace object; every other op is the cloud runner's or the vault's. */
async function keyForCard(store, session, env, card, bot) {
  const facts = await credentialFacts(store, bot);
  return environmentKeyFacts(store, session, env, card, facts);
}

const COMPUTER_OPS = new Set(["status", "live", "wake", "restart", "stop", "raise", "reset"]);

/** A computer bot's reason code, bounded to a word. */
const reasonOf = (value) => (typeof value === "string" && /^[A-Za-z0-9_]{1,32}$/.test(value) ? value : null);
const placeOf = (value) => (value !== null && typeof value === "object" && typeof value.id === "string" ? { id: value.id.slice(0, 64), name: typeof value.name === "string" && value.name.trim() !== "" ? value.name.slice(0, 100) : "a computer" } : null);

/**
 * `status`, `wake` and `stop` for a bot whose card says `runs_on: computer`, answered by its workspace object
 * (`machineRun.js` `serve`). `status` is the cloud answer's shape, so the panel draws it unchanged, plus `computer`
 * and `waiting`. A wake is the owner's own connection's, as for a bot Context runs in its cloud.
 */
async function computerAct(ask, store, session, card, { person, consoleDoor, workspaceId, computers, keyOf = () => credentialFacts(store, ask.bot) }) {
  const where = { bot: ask.bot, owner: card.owner };
  if (ask.op === "status" || ask.op === "live") {
    const includeCharge = ask.op === "status" && card.mine === true && ["deepseek-key", "openrouter-key"].includes(card.props.billing) && (person || (!consoleDoor && await ownerConnection(store, session, card) === "owner"));
    const [answer, key] = await Promise.all([computers({ action: "status", ...where, ...(includeCharge ? { includeCharge: true, receiptOwner: store.actor.userId } : {}) }), ask.op === "live" ? null : keyOf().catch(() => NO_KEY)]);
    if (answer?.ok !== true) return refused(BUSY);
    const status = answer.status ?? {};
    const computer = placeOf(status.computer);
    const reason = reasonOf(status.waiting?.reason);
    const waiting = status.waiting !== null && typeof status.waiting === "object" ? { since: Number.isFinite(status.waiting.since) ? status.waiting.since : 0, ...(reason ? { reason } : {}), long: status.waiting.long === true } : null;
    const last = status.last !== null && typeof status.last === "object" ? status.last : null;
    const run = {
      ...idle,
      state: status.state === "running" ? "running" : status.state === "waiting" ? "waiting" : "idle",
      lastRunAt: Number.isFinite(last?.at) ? last.at : null,
      lastError: typeof last?.outcome === "string" && last.outcome !== "finished" ? `Its last run on a computer ended ${last.outcome.slice(0, 32)}.` : null,
    };
    if (ask.op === "live") return ok({ on: true, live: {
      running: run.state === "running", state: run.state, lastRunAt: run.lastRunAt, elapsedMs: null,
      queueLength: Number.isFinite(status.items) ? status.items : 0, active: null,
    } });
    // Which computer the card names, so an idle bot's panel can say it.
    const wants = answer.chosen !== null && typeof answer.chosen === "object" && typeof answer.chosen.id === "string" ? { id: answer.chosen.id.slice(0, 64), name: typeof answer.chosen.name === "string" && answer.chosen.name.trim() !== "" ? answer.chosen.name.slice(0, 100) : null } : null;
    const state = answer.charge?.status ?? answer.charge;
    const charge = includeCharge && ["ambiguous", "pending"].includes(state) ? state : null;
    const { started, finished, cause, http, fingerprint } = answer.charge ?? {};
    const receipt = charge && Number.isSafeInteger(started) ? { started } : null;
    if (receipt && charge === "ambiguous") {
      if (Number.isSafeInteger(finished) && finished >= started) receipt.finished = finished;
      if (["network", "upstream", "incomplete", "settlement"].includes(cause)) receipt.cause = cause;
      if (Number.isInteger(http) && http >= 100 && http <= 599) receipt.http = http;
      if (typeof fingerprint === "string" && /^[0-9a-f]{64}$/.test(fingerprint)) receipt.fingerprint = fingerprint;
    }
    return ok({ on: true, run, key, ...(includeCharge ? { charge } : {}), ...(receipt ? { receipt } : {}), computer, waiting, chosen: wants, place: { wants: typeof answer.wants === "string" ? answer.wants : null, items: Number.isFinite(status.items) ? status.items : 0, dueAt: Number.isFinite(status.dueAt) ? status.dueAt : null, since: Number.isFinite(status.since) ? status.since : null, last: last === null ? null : { at: run.lastRunAt, outcome: typeof last.outcome === "string" ? last.outcome.slice(0, 32) : null, computer: placeOf(last.computer) } }, current: botRunner.runSettings(card.props) });
  }
  if (ask.op === "raise" || ask.op === "reset") return refused("This bot runs on a computer: it has no daily limit to raise and nothing kept here to reset.");
  if (!hasScope(session, SCOPE_WRITE)) return [{ error: "forbidden" }, 403];
  if (ask.op === "wake" || ask.op === "restart") {
    const asker = person ? "owner" : consoleDoor ? "other" : await operator(ask, store, session, card);
    if (asker === "unread") return refused(BUSY);
    if (asker === "bot") return refused("This connection is signed in as a bot, and only the owner or their delegated admin can wake one.");
    if (asker !== "owner" && asker !== "admin") return refused("Only the owner's own connection can wake a bot.");
    if (ask.op === "restart" && (await computers({ action: "stop", ...where }))?.ok !== true) return refused("Could not stop the computer run. No wake sent.");
    const answer = await computers({ action: "wake", ...where });
    if (ask.op === "restart" && answer?.ok !== true) return refused("Stop succeeded but wake failed. Try wake again.");
    return answer?.ok === true ? ok({ ok: true }) : refused("Its workspace couldn't be reached. Try again.");
  }
  // stop
  const answer = await computers({ action: "stop", ...where });
  if (answer?.ok !== true) return refused("Its workspace couldn't be reached. Try again in a minute.");
  log({ op: "stop", workspaceId, bot: ask.bot, computer: true, stopped: answer.stopped === true });
  return ok({ ok: true, stopped: answer.stopped === true, state: typeof answer.state === "string" ? answer.state.slice(0, 20) : null });
}

/** The bot's runner drops an old "no sign-in" now rather than at its next run. The key is saved whether it hears or not. */
const tellSignedIn = (env, where) => callRunner(env, "/signed-in", where, { timeoutMs: 3_000 });

/**
 * SUPA-267: the app chat's ticket. The person signed in to the app stages their next line to any bot they can mail as
 * urgent (rule 2: every person who can mail the bot, not only its owner), against their own thread with it,
 * `<bot folder>/mail/<handle>.md`. The sender and path come from the session; the object refuses a note the session
 * can't see, and the ticket only takes effect on the matching line, saved through the ordinary note write.
 */
async function chatTicket(ask, store, session, env) {
  if (!hasScope(session, SCOPE_WRITE) || !humanMailUrgentOn(env)) return refused("Chat is unavailable here.");
  const card = await botCardOf(store, ask.bot, { byMail: true }).catch(() => null);
  if (typeof card?.path !== "string" || !card.path.endsWith("/about.md") || card.mail !== ask.bot) return refused("No bot by that name here.");
  const sender = speakerOf(store).toLowerCase();
  if (!/^@[a-z0-9][a-z0-9-]{0,63}$/.test(sender)) return refused("Reopen the chat and try again.");
  const path = card.path.slice(0, -"/about.md".length) + "/mail/" + sender.slice(1) + ".md";
  const at = new Date().toISOString();
  const result = await store.objectMail?.urgent?.(path, { sender, to: ask.bot, at, human: true, typed: true });
  log({ op: "chat", workspaceId: store?.actor?.workspaceId, bot: ask.bot, staged: result?.ok === true });
  return result?.ok === true ? ok({ ok: true, sender, at, path }) : refused("Couldn't mark this message urgent. Try again.");
}

/** Ids only: never a key, a code or a token. */
function log(fields) {
  try {
    console.log(JSON.stringify({ event: "bot_run_app", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}

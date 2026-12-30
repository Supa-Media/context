/**
 * `tex_model`: ONE MODEL ROUND FOR TEX'S OWN WORKER, RUN AND METERED HERE (docs/decisions/texting-assistant/tex-service.md).
 *
 * Tex's Worker holds no model keys of its own by default (`Supa-Media/tex:tex/gateway/agent/modelSeam.js`). When one of its
 * steps needs a model, the job check on a part run on a person's computer first, it asks Context for one round here,
 * through the Tex service's door (`callTexAction`, reached only over the `TexMcp` binding with the person's own grant,
 * never by a model: through `callToolForSession` it is an unknown tool). The round runs on Context's own client
 * (`models/client.js`), never Tex's road, and is metered on the grant's own person as background spend, as the
 * gateway's job check always was.
 *
 *   - `op: "ask"` `{ purpose, model, system, messages: [{ role: "user", text }], effort?, display?, cacheTail? }` →
 *     `{ text, thinking, usage, stop }`. One user message and no tools: a role's instructions and its brief.
 *   - `op: "round"` `{ purpose, body }` → `{ status, refusal, body? }`: one round of a tool-using turn, `body` the
 *     Messages request Tex's road builds (`aiGateway.js` `gatewayBody`), sent as it is through the same payers
 *     (`sendModelBody`). Checked first: only the keys `gatewayBody` writes, no `stream`, a model this deployment runs,
 *     `max_tokens` within the models' ceiling, and a bounded size. `body` comes back, as the provider's text, only on
 *     a 200; `refusal` names only what a 400 was about (`"thinking"`, `"context_management"`), so Tex's road strips or
 *     drops what it would on keys of its own. Each round is metered as it ends.
 *   - `op: "meter"` `{ purpose, model, usage, failed, ms }` → `{}`: a round Tex ran on keys of its own, when a
 *     deployment gives its Worker keys, recorded the same way.
 *   - `op: "share"` `{ purpose, usage: [{ model, input, output, cacheRead, cacheWrite }] }` → `{ used }`: what the run
 *     spent so far, by model, as a whole percent of the person's Tex spend over the last 7 days, priced and summed by
 *     the control plane on the session's own grant (`builtinSpendShare`); the `[used N%]` Tex's note mail carries.
 *   - `op: "start"` `{ purpose }` → `{ allowed, reason }`: whether the person may start a run counted on their daily
 *     cap (a note run, a mail run, a self-review, a Lab note run), asked of the control plane on the session's grant and
 *     counted there, as `noteRun.js` asks it in-process. `reason` is only `"daily_cap"` or null. A job's check takes no
 *     start: its rounds count as background turns.
 *
 * `texted-turn` is the main texted turn run in Tex's own Worker (`Supa-Media/tex:tex/gateway/agent/turnHere.js`), on a
 * person's texting grant or a group chat's. Its rounds run on Tex's own keys (`modelSeam.js`), so it takes `start` and
 * `meter` as the in-process turn asks its control plane (`turn.js` `openProvider`, `prepareBookkeeping.js`): `start`
 * counts the turn on the daily cap, and `meter` records what each model spent with the turn's web decision tokens
 * (`decision`). `background: true` on either is a job's part or report, never on the cap, as in-process, where the
 * same body from Tex's Worker says so. A routine's run there (`routineHere.js`, on its own `context_routines` grant)
 * takes the same purpose as the in-process routine asks it of its control plane: `start` on the daily cap, never as
 * background (a routine is not a job), and `meter` with its web decision tokens; it runs no round here, since its
 * rounds are on Tex's own keys, and a `background` it is sent is never read.
 *
 * `nightly` is a night's run in Tex's own Worker (`Supa-Media/tex:tex/gateway/agent/nightlyHere.js`): the dream, its About me
 * recheck, and housekeeping, each on its own short grant (`context_dreams`, `context_housekeeping`). Its rounds run on
 * Tex's own keys too, so it takes `start` and `meter` as the in-process night asked its control plane (`turn.js`
 * `openProvider`, `jobLog.js` `builtinMeter`): `start` counts the run on the daily cap, never as background, and
 * `meter` records what it spent with no web decision tokens. A `background` or `decision` it is sent is never read.
 * `check-in` is a look run in Tex's own Worker (`Supa-Media/tex:tex/gateway/agent/heartbeatHere.js`), on its own short grant
 * (`context_heartbeat`), counted as a night is: `start` on the daily cap as `openProvider` asked it in-process, and
 * `meter` as `jobLog.js` `builtinMeter` reports a look, with no web decision tokens. Its rounds are Tex's own keys'.
 * `try-it` is the AI tab's Try it run in Tex's own Worker (`Supa-Media/tex:tex/gateway/agent/tryIt.js`, behind
 * `http/tryItDoor.js`), on the console's own grant for a person who edits `@context-lc`, checked on every call from
 * this session and asked of the control plane again at `start` (`startBuiltinTurn` with `tryIt`, which decides from the
 * grant). Its spend is metered as a try (`tryIt: true`), with the router's decision tokens, as the gateway metered it.
 *
 * `bot-run` is a turn of a bot that runs on Tex (SUPA-367), on that one run's own grant (`context_bot_runner_<bot>`),
 * counted once and metered on the bot's person: `start`, `round`, `meter` and `share`.
 *
 * Who pays is the session's own person, never anything in the arguments: `session.accessToken` and
 * `session.workspaceId`, the grant this call came with. Only the grant each purpose runs on, with write scope, reaches
 * it: Tex's texting grants for a job's check, the person's own texting grant for a mail run, and the console's for a
 * run in a note's comments. `purpose` names one of a fixed set; each says how its spend is counted. The one exception
 * to write scope is a texted turn's `start` and `meter` on a texting grant (`readOnlyTurnSpend`): a group member's
 * read-only chat grant has its turn, as in-process, where the turn never asked for write to spend its model.
 */

import { hasScope, SCOPE_WRITE } from "../session.js";
import { askModel, EFFORTS, isGatewayModel, MAX_OUTPUT_TOKENS, modelConfig, sendModelBody } from "../models/client.js";
import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../machines/reach.js";
import { DREAMS_CLIENT_ID, HEARTBEAT_CLIENT_ID, HOUSEKEEPING_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { BOT_OVER_LIMIT, BOT_OVER_OWN_LIMIT } from "../../../../packages/shared/src/texContract/botDoor.cjs";
import { sha256Hex } from "../controlPlane/client.js";
import { botSpendOf } from "../botRunner/spend.js";
import { botOfRun } from "../botRunner/texBotCard.js";
import { toolError } from "./results.js";
import promptBudget from "../../../../packages/shared/src/models/promptBudget.cjs";
import { editsPinnedContext } from "../context/identity.js";
import { ROUTINES_CLIENT_ID } from "./texTurn.js";

const { estimateBodyTokens } = promptBudget;

export const TEX_MODEL_TOOL = "tex_model";
/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";

/**
 * What a round is for, which grants it runs on, and how it counts: a job's check, like a job's turn, counts as a
 * background turn, held to the background ceiling; a run of Tex in a note's comments, or in its mail, counts as a note
 * run, as `noteRun.js` meters it in-process. No purpose is off the cap or unmetered (Finance): a purpose is a
 * string the caller sends, so it can never buy an exemption on its own.
 */
const BOT_RUN_PURPOSE = "bot-run";
const PURPOSES = Object.freeze({
  "job-check": { background: true, clients: [TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID] },
  "mail-run": { noteRun: true, clients: [TEXTS_CLIENT_ID] },
  "note-run": { noteRun: true, clients: [CONSOLE_CLIENT_ID] },
  "texted-turn": { turn: true, clients: [TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID, ROUTINES_CLIENT_ID] },
  // A night's run (`nightlyHere.js`): on the cap as the in-process night was, never background, no decision tokens.
  nightly: { night: true, clients: [DREAMS_CLIENT_ID, HOUSEKEEPING_CLIENT_ID] },
  // A check-in's look (`heartbeatHere.js`): counted as a night is, as the in-process look was.
  "check-in": { night: true, clients: [HEARTBEAT_CLIENT_ID] },
  "try-it": { tryIt: true, clients: [CONSOLE_CLIENT_ID] },
  "lab-note-run": { lab: true, clients: [] },
  // A finished conversation's self-review (`selfReviewHere.js`), on the conversation's own texting grant: counted on
  // the cap and metered on that grant's person, as a mail run is (any texting grant can send this purpose).
  "self-review": { review: true, clients: [TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID] },
  // A turn of a bot that runs on Tex, on that run's own grant (`botRunRefusal`): counted once on the bot's person.
  [BOT_RUN_PURPOSE]: { bot: true, clients: [] },
});
const ALL_CLIENTS = new Set(Object.values(PURPOSES).flatMap((purpose) => purpose.clients));
/**
 * `tex_dev`'s `note_run` (`http/noteRunLabDoor.js`): a Tex developer trying a draft's `noteRun` node from an AI client.
 * Any client's grant reaches it, only while the control plane answers, on that very grant, that its person is a Tex
 * developer (`texLabDeveloper`, asked on every call, never kept). Then it is counted once on that person's daily cap
 * and each round is metered, failing closed, as a mail run is (Finance: a Lab round is never uncounted); the
 * control plane believes its `labRun` flag only for a Tex developer's grant (`builtinModel.ts` `chargedWorkspace`).
 */
const LAB_PURPOSE = "lab-note-run";

/** What a bot's turn asks of its meter: no `ask`, whose one-shot rounds are Tex's own checks. */
const BOT_RUN_OPS = new Set(["start", "round", "meter", "share"]);

/**
 * `purpose: "bot-run"` runs on a bot's own live run grant and nothing else. Whose spend it is comes from the grant (`builtinModel.ts` `chargedWorkspace`: the bot's person's personal workspace), never the call.
 * Null for every other purpose, whose own check already refuses a bot's grant.
 */
function botRunRefusal(args, session) {
  if (args?.purpose !== BOT_RUN_PURPOSE) return null;
  if (botOfRun(session) === null) return toolError("That purpose is a bot's own run on Tex. Use that run's grant, then try again.");
  return BOT_RUN_OPS.has(args.op) ? null : toolError("A bot's run only starts, rounds, meters and shares here. Pass one of those.");
}

/** The top-level keys Tex's road writes into a round's body (`aiGateway.js` `gatewayBody`), and no others. */
const ROUND_KEYS = new Set(["model", "max_tokens", "messages", "system", "tools", "tool_choice", "output_config", "thinking", "context_management"]);
/** Under the door's own 4 MB request cap (`http/texMcpDoor.js`), with room for the call around it. */
const MAX_ROUND_CHARS = 3_000_000;

/** A role's instructions with the map ahead of them, and one brief: generous, but bounded. */
const MAX_SYSTEM_CHARS = 200_000;
const MAX_BRIEF_CHARS = 400_000;
const MAX_MS = 15 * 60 * 1000;
/** A turn's web decision tokens, as `prepareBookkeeping.js` reports them: a search's few, never a book. */
const MAX_DECISION = 1_000_000;
/** A Workers AI model's name, as the built-in turn may run one. */
const WORKERS_AI_MODEL = /^@cf\/[a-z0-9._/-]{1,100}$/;

/** When the day's count starts over: the meter counts by UTC day (`apps/convex/functions/lib/jev/meter.ts` `utcDay`). */
const DAY_MS = 24 * 60 * 60 * 1000;
const nextDay = (at) => (Math.floor(at / DAY_MS) + 1) * DAY_MS;

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const count = (value) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** A tool as `gatewayBody` writes one: a name, its words and schema, a cache mark. No server tool (a `type`) rides along. */
const TOOL_KEYS = new Set(["name", "description", "input_schema", "cache_control"]);
const isCustomTool = (tool) => isObject(tool) && typeof tool.name === "string" && isObject(tool.input_schema) && Object.keys(tool).every((key) => TOOL_KEYS.has(key));
const usageOf = (usage) => ({ input: count(usage?.input), output: count(usage?.output), cacheRead: count(usage?.cacheRead), cacheWrite: count(usage?.cacheWrite) });

/** The texting grants whose turn runs, and is counted, whatever their scope (`READ_ONLY_TURN_OPS`). */
const READ_ONLY_TURN_CLIENTS = new Set([TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID]);
/**
 * What a read-only texting grant may ask: a texted turn's `start` and `meter`, and nothing else. In-process the turn
 * never asked for write scope to spend its model (`turn.js` `openProvider`): a group member's read-only chat grant
 * (`context:read`, so the chat's turn writes nothing) still has its turn, counted and metered by the control plane on
 * that grant's own person. Its rounds run on Tex's own keys, so `round` and `ask` are not among these, and every other
 * purpose (a job's check, a mail run, a note run, a try) keeps asking for write scope.
 */
const READ_ONLY_TURN_OPS = new Set(["start", "meter", "share"]);
const readOnlyTurnSpend = (args, session) => args?.purpose === "texted-turn" && READ_ONLY_TURN_OPS.has(args?.op) && READ_ONLY_TURN_CLIENTS.has(session?.actorClientId);

/** The one user message of an ask, or null. */
function briefOf(messages) {
  if (!Array.isArray(messages) || messages.length !== 1) return null;
  const [message] = messages;
  if (message === null || typeof message !== "object" || message.role !== "user" || typeof message.text !== "string") return null;
  return message.text.length > 0 && message.text.length <= MAX_BRIEF_CHARS ? message.text : null;
}

/**
 * One `tex_model` call for `session`. `door` is what the Tex service's door hands an action (`texMcpDoor.js`): this
 * deployment's env and control plane; without them (Tex in-process in the gateway, which runs its own road) it refuses.
 */
export async function texModelAction(args, session, { env = null, controlPlane = null, store = null, spend = botSpendOf(store, session), ask = askModel, send = sendModelBody, now = Date.now } = {}) {
  if (env === null || controlPlane === null || typeof controlPlane.recordBuiltinUsage !== "function") return toolError("No model door here. Call it over the TexMcp binding instead.");
  if (args?.purpose === LAB_PURPOSE) return labAction(args, session, { env, controlPlane, ask, send, now });
  const botRefused = botRunRefusal(args, session);
  if (botRefused !== null) return botRefused;
  const botRun = args?.purpose === BOT_RUN_PURPOSE;
  if (!(botRun || ALL_CLIENTS.has(session?.actorClientId)) || !(hasScope(session, SCOPE_WRITE) || readOnlyTurnSpend(args, session))) return toolError("Only Tex's own texting grants and the app's ask for a model round. Use one of those grants, then try again.");
  if (typeof session.accessToken !== "string" || session.accessToken === "" || typeof session.workspaceId !== "string") return toolError("No grant to meter on. Pass a texting grant, then try again.");
  const a = args !== null && typeof args === "object" && !Array.isArray(args) ? args : {};
  const purpose = typeof a.purpose === "string" && Object.hasOwn(PURPOSES, a.purpose) ? a.purpose : null;
  if (purpose === null) return toolError("Pass a known purpose.");
  // Each purpose on its own grant: a mail run on the person's own texting grant (`http/mailRunDoor.js`), never a group
  // chat's; a note's comments on the console's (`http/noteRunDoor.js`); a job's check on Tex's texting grants.
  if (!botRun && !PURPOSES[purpose].clients.includes(session.actorClientId)) return toolError("That purpose is not this grant's. Use the grant it runs on, then try again.");
  // A try is for the people who edit `@context-lc`, asked of this session on every call (the control plane again at start).
  if (PURPOSES[purpose].tryIt === true && !editsPinnedContext(session)) return toolError("Try it is for the people who can edit @context-lc. Ask for edit access there, then try again.");
  // A texted turn's job part or report is never on the cap (`texted-turn`); every other purpose's own setting stands.
  // A routine's run is never a job's part: on the cap, and it only starts and meters (its rounds are Tex's own keys').
  // A share reads the meter and spends nothing: any purpose asks it, on its own grant.
  if (a.op === "share") return shareAction(a, session, controlPlane);
  const routine = session.actorClientId === ROUTINES_CLIENT_ID;
  if (routine && a.op !== "start" && a.op !== "meter") return toolError("A routine's run only starts and meters here. Pass op start or meter.");
  const background = PURPOSES[purpose].background === true || (PURPOSES[purpose].turn === true && a.background === true && !routine);
  if (botRun && a.op !== "meter") {
    const over = await ownLimit(spend);
    if (over?.isError) return over;
    if (over !== null) return a.op === "start" ? ok({ allowed: false, reason: BOT_OVER_OWN_LIMIT, until: over.until }) : overLimit("This bot, or all the bots together, reached today's limit. Try again tomorrow, or have the limit raised.", BOT_OVER_OWN_LIMIT, over.until);
  }
  if (a.op === "start") return startAction(session, { purpose, controlPlane, background, now });
  // A night's rounds run on Tex's own keys (`nightlyHere.js`): here it only starts and meters.
  if (PURPOSES[purpose].night === true && a.op !== "meter") return toolError("A night only starts and meters here. Pass op start or meter.");
  const decision = countsDecision(purpose) ? Math.min(count(a.decision), MAX_DECISION) : 0;
  const flags = { ...(PURPOSES[purpose].noteRun ? { noteRun: true } : {}), ...(PURPOSES[purpose].tryIt ? { tryIt: true } : {}) };
  // Only Tex's own-key reports can be resent. Never let an ID suppress a fresh provider call.
  let botReport;
  if (botRun && a.op === "meter" && a.reportId !== undefined) {
    if (typeof a.reportId !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(a.reportId)) return toolError("Pass a valid meter report ID.");
    // Bind the receipt to the grant and normalized charge. Matching usage alone can be two real rounds.
    botReport = await sha256Hex(JSON.stringify([session.accessToken, a.reportId, a.model, usageOf(a.usage), a.failed === true]));
    flags.botReport = botReport;
  }
  const personMeter = meterFor(session, { purpose, controlPlane, decision, background, flags });
  const meterAs = botRun ? countedOnBot(personMeter, session, spend, botReport) : personMeter;
  // A round's own place on the daily cap: counted once with its run's start, or now when it had none.
  const gate = () => roundGate(session, { purpose, controlPlane, background, flags, now });
  return modelOp(a, session, { env, purpose, meterAs, gate, ask, send, now });
}

/**
 * The meter for one purpose's spend on the session's own person: `meterAs(model)` reports a round, and answers whether
 * the meter took it: true, or false when it could not be reached or refused it (logged, never text).
 */
function meterFor(session, { purpose, controlPlane, decision, background, flags }) {
  return (model) => async (usage, failed, ms) => {
    try {
      const recorded = await controlPlane.recordBuiltinUsage(session.accessToken, session.workspaceId, { ...usageOf(usage), model, decision, failed, ms, background, ...flags });
      if (recorded === true) return true;
    } catch {
      // Logged below: the round that spent it is refused (`roundAction`), never left unmetered in silence.
    }
    console.log(JSON.stringify({ event: "tex_model_meter_unreachable", purpose, workspace: String(session.workspaceId), grant: session.grantId ?? null }));
    return false;
  };
}

/** A round refused for a limit that lifts, said in words and in the contract's shape. */
const overLimit = (words, refused, until) => ({ ...toolError(words), structuredContent: { refused, until } });

/** The bot's own limit for today (`botRunner/spend.js`): null under it, `{until}` over it, or an error where it can't be read. */
async function ownLimit(spend) {
  try {
    const { over, until } = await spend.check();
    return over ? { until } : null;
  } catch {
    return toolError("What this bot spent today couldn't be read, so nothing was run. Try again in a minute.");
  }
}

/**
 * What a bot's report with no token count is counted as: about one full round in. Tex's Worker says so little when a
 * turn it ran on its own keys failed (`op: "meter"`, `usage: null`).
 */
const UNSIZED_INPUT = 100_000;
const noTokens = (usage) => Object.values(usageOf(usage)).every((tokens) => tokens === 0);

/** Statuses whose request the provider turned away unread, and never bills: every 4xx but a timeout, and overloaded. */
const neverBilled = (status) => status === 529 || (Number.isInteger(status) && status >= 400 && status < 500 && status !== 408);

/**
 * A bot's round, counted on the bot's own day before its person's meter: a count that could not be written is a round
 * not metered. `estimate` is what the round is counted as where it was sent and its cost isn't known, so failing rounds
 * reach the bot's limit too. The person's meter keeps what was said, with nothing guessed.
 */
function countedOnBot(meterAs, session, spend, botReport) {
  return (model) => async (usage, failed, ms, estimate = null) => {
    try {
      await spend.add(model, estimate ?? usage, botReport);
    } catch {
      console.log(JSON.stringify({ event: "bot_spend_unwritten", workspace: String(session.workspaceId), grant: session.grantId ?? null }));
      return false;
    }
    return await meterAs(model)(usage, failed, ms);
  };
}

/**
 * May this round spend, on the daily cap (Finance's option (a))? The control plane counts each run once, by its
 * token: a round whose start was counted is allowed with no second count, and a round with no start is counted now,
 * so it is refused once over the cap. A job's check counts as a background turn, held to the background ceiling as its
 * job's turns are. A control plane that cannot be reached is a refusal that says so, never a yes. Null to go on.
 */
async function roundGate(session, { purpose, controlPlane, background, flags, now }) {
  let verdict;
  try {
    if (typeof controlPlane.startBuiltinTurn !== "function") throw new Error("no gate");
    verdict = await controlPlane.startBuiltinTurn(session.accessToken, session.workspaceId, { ...flags, background, round: true });
  } catch {
    console.log(JSON.stringify({ event: "tex_model_meter_unreachable", purpose, workspace: String(session.workspaceId), grant: session.grantId ?? null, at: "gate" }));
    return toolError("The model meter could not be reached, so no round was run. Try again in a minute.");
  }
  if (verdict?.allowed === true) return null;
  if (verdict?.reason === "daily_cap") {
    console.log(JSON.stringify({ event: "tex_model_cap_refused", purpose, workspace: String(session.workspaceId), grant: session.grantId ?? null }));
    const words = "Today's model rounds are used up for this person. Try again tomorrow.";
    // A bot's run is told in data too, so its work can wait for the day to turn (`botDoor.cjs`).
    return purpose === BOT_RUN_PURPOSE ? overLimit(words, BOT_OVER_LIMIT, nextDay(now())) : toolError(words);
  }
  return toolError("This round may not use Context's model. Check the person's plan, then try again.");
}

/**
 * `purpose: "lab-note-run"`: refused unless the control plane answers, on this very grant, that its person is a Tex
 * developer; asked on every call, before anything else. Then it is a run like a mail run: `start` counts it
 * once on that person's daily cap, a round with no start is counted then, and every round is metered, failing closed.
 */
async function labAction(a, session, { env, controlPlane, ask, send, now }) {
  if (typeof session?.accessToken !== "string" || session.accessToken === "" || typeof session.workspaceId !== "string") return toolError("No grant to run on. Pass the Lab's own grant, then try again.");
  if (typeof controlPlane?.texLabDeveloper !== "function") return toolError("No control plane here. Call it over the TexMcp binding instead.");
  // `/gateway/tex/lab-developer`: the Lab test chats' `who`, asked here before, left with them (2026-11-30). A failure is no.
  const developer = await Promise.resolve(controlPlane.texLabDeveloper(session.accessToken)).catch(() => false);
  if (developer !== true) return toolError("Only Tex developers run Lab rounds. Ask for Lab access, then try again.");
  const flags = { labRun: true };
  if (a.op === "start") return countedStart(session, controlPlane, flags);
  const meterAs = meterFor(session, { purpose: LAB_PURPOSE, controlPlane, decision: 0, background: false, flags });
  const gate = () => roundGate(session, { purpose: LAB_PURPOSE, controlPlane, background: false, flags });
  return modelOp(a, session, { env, purpose: LAB_PURPOSE, meterAs, gate, ask, send, now });
}

/** Whether a purpose's spend is a whole turn's: its web decision tokens counted, a Workers AI model metered by name. */
function countsDecision(purpose) {
  return PURPOSES[purpose]?.turn === true || PURPOSES[purpose]?.tryIt === true;
}

/** `round`, `meter` or `ask` for a session already cleared for `purpose`, metered by `meterAs(model)`. */
async function modelOp(a, session, { env, purpose, meterAs, gate, ask, send, now }) {
  if (a.op === "round") return roundAction(a.body, session, { env, purpose, meterAs, gate, send, now });
  // A texted turn, a try or a night may also have run on the Workers AI binding (`builtin.js` `canRunBuiltin`): metered by its name, as in-process.
  const builtinAlso = countsDecision(purpose) || PURPOSES[purpose].night === true;
  // Allow this exact external model only for accounting on Tex's own text route.
  const staffFlash = purpose === "texted-turn" && a.op === "meter" && a.model === "deepseek/deepseek-v4.1-flash-1214";
  const metered = staffFlash || isGatewayModel(a.model) || (builtinAlso && a.op === "meter" && typeof a.model === "string" && WORKERS_AI_MODEL.test(a.model));
  if (!metered) return toolError("Pass a model this deployment runs.");
  const meter = meterAs(a.model);
  if (a.op === "meter") {
    const kept = await meter(usageOf(a.usage), a.failed === true, Number.isFinite(a.ms) ? Math.min(Math.max(0, Math.round(a.ms)), MAX_MS) : 0, noTokens(a.usage) ? { input: UNSIZED_INPUT } : null);
    // A bot's own spend holds its limit, so a report of it that was not kept is said, to be sent again.
    if (!kept && purpose === BOT_RUN_PURPOSE) {
      const error = toolError("That spend couldn't be counted. Send it again in a minute.");
      return a.reportId === undefined ? error : { ...error, structuredContent: { retryReport: a.reportId } };
    }
    return ok({});
  }
  if (a.op !== "ask") return toolError("Pass op ask, round, meter or start.");
  const user = briefOf(a.messages);
  if (user === null) return toolError("Pass one user message.");
  if (a.system !== undefined && (typeof a.system !== "string" || a.system.length > MAX_SYSTEM_CHARS)) return toolError("Pass the instructions as one string.");
  if (Array.isArray(a.tools) && a.tools.length > 0) return toolError("A round here takes no tools. Drop them, then try again.");
  const config = modelConfig(env);
  if (config === null) return toolError("No model gateway configured. Try again once one is set.");
  // Fails closed like a round (Finance): on the daily cap, and never run with no meter.
  const closed = await gate();
  if (closed !== null) return closed;
  const started = now();
  let answer;
  try {
    answer = await ask(
      { model: a.model, system: a.system, user, ...(EFFORTS.has(a.effort) ? { effort: a.effort } : {}), ...(a.display === "summarized" ? { display: "summarized" } : {}), ...(a.cacheTail === false ? { cacheTail: false } : {}) },
      config,
      { metadata: { feature: "assistant", workspace: String(session.workspaceId), client: purpose } },
    );
  } catch (error) {
    await meter(null, true, now() - started);
    // Which way it failed, never what it said (`ModelError` is a phrase).
    return toolError(`The model round failed (${typeof error?.reason === "string" ? error.reason : "error"}). Try again.`);
  }
  // Metering fails closed: an ask whose spend could not be recorded is not handed back.
  if (!(await meter(answer.usage, false, now() - started))) {
    return toolError("The model meter could not be reached, so this answer was not kept. Try again in a minute.");
  }
  return ok({ text: answer.text ?? "", thinking: answer.thinking ?? "", usage: usageOf(answer.usage), stop: answer.stop ?? null });
}

/** The most models one share names: a turn runs on one or two (`modelPlan.js`). */
const MAX_SHARE_PARTS = 8;

/** `op: "share"`: the run's spend by model, as the control plane's whole percent of the week. */
async function shareAction(a, session, controlPlane) {
  const parts = Array.isArray(a.usage) ? a.usage.filter((part) => isObject(part) && typeof part.model === "string" && part.model !== "") : [];
  if (parts.length === 0 || parts.length > MAX_SHARE_PARTS || typeof controlPlane.builtinSpendShare !== "function") return toolError("Pass the run's usage by model, then try again.");
  let share = null;
  try {
    share = await controlPlane.builtinSpendShare(session.accessToken, session.workspaceId, parts.map((part) => ({ model: part.model, ...usageOf(part) })));
  } catch {
    share = null;
  }
  if (!Number.isInteger(share?.used)) return toolError("The meter could not be read just now. Try again in a minute.");
  return ok({ used: share.used });
}

/** Why a round's body is refused, as a tool error, or null when it may be sent. Nothing of the body is echoed. */
function roundRefusal(body) {
  if (!isObject(body)) return toolError("Pass the round's body as one object.");
  if (Object.hasOwn(body, "stream")) return toolError("A round here is never streamed. Drop stream, then try again.");
  if (Object.keys(body).some((key) => !ROUND_KEYS.has(key))) return toolError("Pass only the keys Tex's road writes, then try again.");
  if (typeof body.model !== "string" || !isGatewayModel(`anthropic/${body.model}`)) return toolError("Pass a model this deployment runs.");
  if (!Number.isInteger(body.max_tokens) || body.max_tokens < 1 || body.max_tokens > MAX_OUTPUT_TOKENS) return toolError("Pass max_tokens within the models' ceiling.");
  if (!Array.isArray(body.messages) || body.messages.length === 0) return toolError("Pass the round's messages as a list.");
  if (body.tools !== undefined && (!Array.isArray(body.tools) || !body.tools.every(isCustomTool))) return toolError("Pass the tools as a list of named tools with their schemas.");
  if (body.system !== undefined && typeof body.system !== "string" && !Array.isArray(body.system)) return toolError("Pass the instructions as a string or a list of blocks.");
  for (const key of ["tool_choice", "output_config", "thinking", "context_management"]) {
    if (body[key] !== undefined && !isObject(body[key])) return toolError(`Pass ${key} as an object.`);
  }
  let size;
  try {
    size = JSON.stringify(body).length;
  } catch {
    return toolError("Pass a body that is plain JSON.");
  }
  if (size > MAX_ROUND_CHARS) return toolError("That round is too large. Use a shorter history, then try again.");
  return null;
}

/** The token counts of a 200's text, in the meter's names; zeros when it does not read. */
function roundUsage(text) {
  try {
    const usage = JSON.parse(text)?.usage;
    return usageOf({ input: usage?.input_tokens, output: usage?.output_tokens, cacheRead: usage?.cache_read_input_tokens, cacheWrite: usage?.cache_creation_input_tokens });
  } catch {
    return usageOf(null);
  }
}

/** `op: "round"`: one checked body through Context's payers, metered on the session's person whatever it answered. */
async function roundAction(body, session, { env, purpose, meterAs, gate, send, now }) {
  const refused = roundRefusal(body);
  if (refused !== null) return refused;
  const config = modelConfig(env);
  if (config === null) return toolError("No model gateway configured. Try again once one is set.");
  const closed = await gate();
  if (closed !== null) return closed;
  const meter = meterAs(`anthropic/${body.model}`);
  const started = now();
  // Its input at list price: what a round is counted as when it was sent and nothing says what it cost.
  const estimate = () => ({ input: estimateBodyTokens(body) });
  let answer;
  try {
    answer = await send(body, config, { metadata: { feature: "assistant", workspace: String(session.workspaceId), client: purpose } });
  } catch (error) {
    // No answer came back: it may still have run, and been billed.
    await meter(null, true, now() - started, estimate());
    // Which way it failed, never what it said (`ModelError` is a phrase).
    return toolError(`The model round failed (${typeof error?.reason === "string" ? error.reason : "error"}). Try again.`);
  }
  const served = answer.status === 200 && typeof answer.text === "string";
  // Metering fails closed: a round whose spend could not be recorded is not handed back.
  const usage = served ? roundUsage(answer.text) : null;
  const unknown = served ? noTokens(usage) : !neverBilled(answer.status);
  if (!(await meter(usage, !served, now() - started, unknown ? estimate() : null))) {
    return toolError("The model meter could not be reached, so this round's answer was not kept. Try again in a minute.");
  }
  const refusal = answer.refusal === "thinking" || answer.refusal === "context_management" ? answer.refusal : null;
  return ok({ status: answer.status ?? null, refusal, ...(served ? { body: answer.text } : {}) });
}

/**
 * `op: "start"`: may the session's person start a run counted on their daily cap, asked of the control plane on their
 * own grant and counted there (`startBuiltinTurn`, as `noteRun.js` asks in-process). Only for a purpose that counts as
 * a note run. A control plane that cannot be reached is a refusal that says so, never a yes.
 */
async function startAction(session, { purpose, controlPlane, background, now }) {
  if (PURPOSES[purpose].turn === true) return turnStart(session, controlPlane, background);
  // A night is counted as `openProvider` counted it in-process: on the cap, with no options.
  if (PURPOSES[purpose].night === true) return turnStart(session, controlPlane, false);
  if (PURPOSES[purpose].tryIt === true) return tryStart(session, controlPlane);
  if (PURPOSES[purpose].noteRun === true) return countedStart(session, controlPlane, { noteRun: true });
  // A self-review counts as a mail run does, on the texting grant's own person.
  if (PURPOSES[purpose].review === true) return countedStart(session, controlPlane, {});
  // So does a bot's run, on the bot's person; over the cap, it is also told until when.
  if (PURPOSES[purpose].bot === true) return countedStart(session, controlPlane, {}, () => ({ until: nextDay(now()) }));
  // A job's check takes no start: each of its rounds is counted as a background turn (`roundGate`).
  return toolError("That purpose takes no start: its rounds are counted as they run. Ask for a round instead.");
}

/** `op: "start"` for a run counted once on the daily cap with `options` (`startBuiltinTurn`, as `noteRun.js` asks). */
async function countedStart(session, controlPlane, options, overCap = () => ({})) {
  if (typeof controlPlane.startBuiltinTurn !== "function") return toolError("No control plane here. Call it over the TexMcp binding instead.");
  let verdict;
  try {
    verdict = await controlPlane.startBuiltinTurn(session.accessToken, session.workspaceId, options);
  } catch {
    return toolError("The control plane did not answer. Try again in a minute.");
  }
  const capped = verdict?.allowed !== true && verdict?.reason === "daily_cap";
  return ok({ allowed: verdict?.allowed === true, reason: capped ? "daily_cap" : null, ...(capped ? overCap() : {}) });
}

/** A control plane's reason for a refused start, as a code only (`builtinModel.ts`): never its words. */
const REASON = /^[a-z_]{1,40}$/;

/**
 * `op: "start"` for a try: may the person spend the built-in model on Try it, asked of the control plane with `tryIt`
 * (it checks the grant is the console's and its person edits `@context-lc`), as `/agent/try` asked in-process. `reason`
 * is the control plane's code (`daily_cap`, `not_texts`, ...), so the try answers with it as before.
 */
async function tryStart(session, controlPlane) {
  if (typeof controlPlane.startBuiltinTurn !== "function") return toolError("No control plane here. Call it over the TexMcp binding instead.");
  let verdict;
  try {
    verdict = await controlPlane.startBuiltinTurn(session.accessToken, session.workspaceId, { tryIt: true });
  } catch {
    return toolError("The control plane did not answer. Try again in a minute.");
  }
  return ok({ allowed: verdict?.allowed === true, reason: typeof verdict?.reason === "string" && REASON.test(verdict.reason) ? verdict.reason : null });
}

/** `op: "start"` for a texted turn: may it spend the built-in model, counted on the cap unless `background` (`turn.js` `openProvider`). */
async function turnStart(session, controlPlane, background) {
  if (typeof controlPlane.startBuiltinTurn !== "function") return toolError("No control plane here. Call it over the TexMcp binding instead.");
  let verdict;
  try {
    verdict = await controlPlane.startBuiltinTurn(session.accessToken, session.workspaceId, background ? { background: true } : undefined);
  } catch {
    return toolError("The control plane did not answer. Try again in a minute.");
  }
  // No verdict (a token or workspace the control plane does not know) is a no, as `openProvider` reads it.
  return ok({ allowed: verdict?.allowed === true, reason: verdict?.reason === "daily_cap" ? "daily_cap" : verdict?.allowed === true ? null : "not_allowed" });
}

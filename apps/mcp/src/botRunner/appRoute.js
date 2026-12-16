/**
 * `POST /app/bots/run`: the bot panel's Run and Spend (`projects/bot-runner`, SUPA-208), for the app's own console
 * session. On for everyone since Dev's launch (2026-12-11); a deployment whose runner is off (`CONTEXT_BOT_RUNNER`) answers
 * every ask `{on: false}` and the panel draws nothing new.
 *
 * - `{op: "status", bot}` → `{on, run: {state, spentUsd, raisedUsd, tokensIn, tokensOut, runsToday, lastRunAt,
 *   lastError, health, workspace: {kept, at}}, key: {saved, billing, ends}}`. `health` is `{ok: true}` or `{ok: false, why, words}`: the
 *   runner's own check (`infra/bot-runner/src/health.js`), `words` one plain sentence for the panel.
 * - `{op: "raise", bot}` → `{ok, raisedUsd}`: today's limit goes up by `RAISE_STEP` dollars, until midnight ET.
 * - `{op: "reset", bot}` → `{ok, dropped}`: the bot's kept workspace (its last run's container snapshot) is dropped,
 *   so its next run starts from a fresh container.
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
 *
 * Only the bot's own person: a bot whose card names somebody else is refused. A bot with no card yet may have its
 * credential saved (Add a bot signs in before it creates the card), and only its own person's entry is ever opened.
 * The run settings themselves (runs on, harness, model, billing, plan, daily limit) are card lines, written as any
 * card line is, so an agent sets them the same way.
 */

import { configureFallback, fallbackOps, validFallback } from "./fallbacks.js";
import { createGoogleBot } from "./antigravity.js";
import { isSwitchAsk, validSwitchAsk, switchAct } from "./switch.js";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { objectReader } from "../store/objectLookup.js";
import { unifiedInbox } from "./unified.js";
import { speakerOf } from "../tools/notes/botCards.js";
import { runnerCard } from "./cards.js";
import { credentialFacts, editClaude, harnessInjection, saveCredential } from "./credential.js";
import { listNetworkSecrets, removeNetworkSecret, saveNetworkSecret } from "./networkSecrets.js";
import { callRunner, runnerBound } from "./runnerClient.js";

const { BILLINGS, CLAUDE_SIGN_IN, RAISE_STEP } = botRunner;

export const BOT_RUN_PATH = "/app/bots/run";
/** Whether this deployment runs bots: its switch on and the runner bound (never a preview). */
export function runnerOn(env) {
  return env?.CONTEXT_BOT_RUNNER === "on" && runnerBound(env);
}

const MAX_BODY_BYTES = 4096;
const CLAUDE_OPS = new Set(["claude-add", "claude-primary", "claude-backup", "claude-remove"]);
const MANUAL_OPS = new Set(["wake", "urgent"]);
const OPS = new Set([...MANUAL_OPS, "status", "raise", "reset", "key", "login-start", "login-finish", "secret", "secrets", "secret-remove"]);
const ENVIRONMENT_OPS = new Set(["secret", "secrets", "secret-remove"]);
const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LOGIN_ID = /^[a-z0-9]{8,64}$/;
const CODE = /^[\x21-\x7e]{4,512}$/;
const WRITES = new Set([...MANUAL_OPS, "raise", "reset", "key", "login-start", "login-finish", "secret", "secret-remove"]);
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
  if (fallbackOps.has(body.op)) return typeof body.bot === "string" && BOT.test(body.bot) && validFallback(body) ? body : null;
  if (isSwitchAsk(body)) return typeof body.bot === "string" && BOT.test(body.bot) && validSwitchAsk(body) ? body : null;
  if (CLAUDE_OPS.has(body.op)) {
    if (typeof body.bot !== "string" || !BOT.test(body.bot) ||
        typeof body.revision !== "string" || !/^[a-f0-9-]{1,40}$/.test(body.revision)) return null;
    if (body.op !== "claude-add") return Object.keys(body).length === 3 ? body : null;
    return Object.keys(body).length === 5 && typeof body.loginId === "string" && LOGIN_ID.test(body.loginId) &&
      typeof body.code === "string" && CODE.test(body.code.trim()) ? body : null;
  }
  const allowed = new Set(["op", "bot", "billing", "secret", "loginId", "code", "environment", "host", "header", "scheme"]);
  if (Object.keys(body).some((key) => !allowed.has(key))) return null;
  if (!OPS.has(body.op) || typeof body.bot !== "string" || !BOT.test(body.bot)) return null;
  if (MANUAL_OPS.has(body.op) && Object.keys(body).length !== 2) return null;
  if (body.op === "key" && (!BILLINGS.includes(body.billing) || typeof body.secret !== "string")) return null;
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

function runOf(answer) {
  if (answer === null || typeof answer !== "object" || typeof answer.state !== "string") return idle;
  const number = (value) => (Number.isFinite(value) ? value : 0);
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

const refused = (message) => [{ error: "refused", message }, 409];
const ok = (body) => [body, 200];

/** A wake spends the owner's budget. An empty bot list from a failed lookup
 * cannot prove a grant is unbound, so check the authoritative bindings directly. */
export async function unboundOwner(store, session, card) {
  const actor = store?.actor;
  if (!actor || !session || card?.mine !== true || actor.helper || session.helper || actor.groupChat || session.texChatId) return false;
  if (!hasScope(session, SCOPE_READ) || !hasScope(session, SCOPE_WRITE)) return false;
  const { actorClientId, actorUserId, workspaceId, grantId } = session;
  if (![actorClientId, actorUserId, workspaceId, grantId].every((id) => typeof id === "string" && id.trim() !== "")) return false;
  if (actor.clientId !== actorClientId || actor.userId !== actorUserId || actor.grantId !== grantId || actor.workspaceId !== workspaceId) return false;
  if (actorClientId.startsWith("context_bot_runner_") || actorClientId === "context_tex_machine_run") return false;
  try {
    const reader = objectReader(store.objectReading ?? {});
    if (reader?.workspaceId !== workspaceId || reader.judged.audience !== "member") return false;
    const answer = await reader.client.mail.bound({ ...reader.judged, grantId });
    if (answer?.served !== true || !Array.isArray(answer.bots) || answer.bots.length !== 0) return false;
    // Bindings created before the workspace migration can still be carried on first use.
    if (typeof store.botHooks === "function") {
      const carried = await store.botHooks({ action: "carried" });
      if (carried?.bot !== null) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * One ask, for the app's route and the MCP door alike (agent-first: what the panel does, an agent does): `[body,
 * status]`. `store.actor` is the session's person.
 */
export async function runAct(ask, store, session, env, { consoleDoor = false } = {}) {
  const person = consoleDoor && session?.actorClientId === "context_console";
  if ((ask.op === "urgent" || (consoleDoor && ask.op === "wake")) && !person) return [{ error: "forbidden" }, 403];
  if (!hasScope(session, SCOPE_READ)) return [{ error: "forbidden" }, 403];
  if (!runnerOn(env)) return ok({ on: false });
  if (WRITES.has(ask.op) && !hasScope(session, SCOPE_WRITE)) return [{ error: "forbidden" }, 403];
  const workspaceId = store?.actor?.workspaceId;
  const card = await runnerCard(store, ask.bot).catch(() => null);
  if (card !== null && !card.mine) return refused("Only the bot's own person changes how it runs.");
  const where = { workspaceId, bot: ask.bot };
  const name = card?.name ?? ask.bot;
  log({ op: ask.op, workspaceId, bot: ask.bot });

  if (ask.op==="create" && ask.harness==="antigravity") {
    if (card || !validSwitchAsk(ask) || !hasScope(session,SCOPE_WRITE) || (!person && (consoleDoor || !await unboundOwner(store,session,{mine:true})))) return refused("Use an unbound owner connection and a new bot name.");
    return createGoogleBot(ask,store,session);
  }
  if (fallbackOps.has(ask.op)) {
    if (!card?.mine || !hasScope(session, SCOPE_WRITE) ||
        (!person && (consoleDoor || !await unboundOwner(store,session,card)))) return [{error:"forbidden"},403];
    const result = await configureFallback(store,session,card,ask).catch(() => ({error:"Reopen Harness and try again."}));
    if (result.error) return refused(result.error);
    if (ask.op !== "fallback-list") await callRunner(env,"/next-run",where);
    return ok(result);
  }
  if (CLAUDE_OPS.has(ask.op)) {
    if (!card?.mine || !hasScope(session, SCOPE_WRITE) ||
        (!person && (consoleDoor || ask.op === "claude-add" || !await unboundOwner(store, session, card)))) {
      return [{ error: "forbidden" }, 403];
    }
    let token;
    if (ask.op === "claude-add") {
      const login = await callRunner(env, "/login/finish", { ...where, loginId: ask.loginId, code: ask.code.trim() }, { timeoutMs: 90_000 });
      if (!login?.token) return refused("Sign in to the backup Claude account again.");
      token = login.token;
    }
    if (token) {
      const { model, harness, billing } = botRunner.runSettings(card.props);
      if (harness !== "claude-code" || billing !== CLAUDE_SIGN_IN) return refused("Select Claude Code and sign in with a Claude plan first.");
      const tested = await callRunner(env, "/probe", { ...where, model, harness:"claude-code",
        ...harnessInjection({ billing: CLAUDE_SIGN_IN, token },model) }, {timeoutMs:80000});
      if (!tested?.ok) return refused("The backup failed its Claude test. Check its plan and sign in again.");
    }
    const result = await editClaude(store, ask, token).catch(() => ({ error: "Reopen Billing and check the saved sign-ins." }));
    return result.error ? refused(result.error) : ok(result);
  }
  if (isSwitchAsk(ask)) {
    if (!validSwitchAsk(ask) || !hasScope(session,SCOPE_WRITE) || (!person && (consoleDoor || !await unboundOwner(store,session,card)))) return [{error:"forbidden"},403];
    return switchAct(ask,store,session,env,card,person).catch(()=>refused("Couldn't check the connection. Reopen Setup and try again."));
  }

  const manual = (MANUAL_OPS.has(ask.op) || ask.op === "status") && hasScope(session, SCOPE_WRITE) && card?.mine === true &&
    botRunner.runsOnCloudflare(card.props) && unifiedInbox(env, session.workspaceSlug) &&
    (person || (!consoleDoor && await unboundOwner(store, session, card)));
  if (MANUAL_OPS.has(ask.op)) {
    if (!manual) return refused("Wake is available only for your managed bots.");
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
    const answer = await callRunner(env, "/deliver", {
      ...where, owner: card.owner, botName: name, batchMinutes: botRunner.runSettings(card.props).batchMinutes,
      urgent: true, item: { type: "wake", unified: "1", urgency: "urgent", version: crypto.randomUUID() },
    });
    return answer?.ok === true ? ok({ ok: true }) : refused("The runner couldn't be reached. Try again.");
  }
  if (ask.op === "status") {
    if (card === null) return ok({ on: true, run: idle, key: { saved: false, billing: null, ends: null } });
    const [run, key] = await Promise.all([callRunner(env, "/status", where), credentialFacts(store, ask.bot)]);
    return ok({ on: true, run: runOf(run), key, ...(manual ? {current:botRunner.runSettings(card.props),active:run?.active??null} : {}), ...(manual ? { manual: true } : {}) });
  }
  if (ask.op === "raise") {
    if (card === null) return refused("Add the bot first.");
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
  if (ask.op === "key") {
    const saved = await saveCredential(store, { bot: ask.bot, name, billing: ask.billing, secret: ask.secret }).catch(() => ({ error: "The vault couldn't be reached. Try again." }));
    return saved.error ? refused(saved.error) : ok({ ok: true, ends: saved.ends });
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
  return saved.error ? refused(saved.error) : ok({ ok: true, ends: saved.ends });
}

/** Ids only: never a key, a code or a token. */
function log(fields) {
  try {
    console.log(JSON.stringify({ event: "bot_run_app", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}

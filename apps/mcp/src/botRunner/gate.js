import { flagOn } from "../flags.js";
import { orderForPlan, usageAssignmentFor } from "../usagePools/runnerPlan.js";
/**
 * The gateway's side of a bot runner run (`projects/bot-runner`, SUPA-208), for the runner Worker alone: a named
 * entrypoint (`BotRunnerGate` in `index.js`) with no public URL, reached only through the runner's service binding.
 *
 * - `POST /runner/start` `{workspaceId, bot, owner, botName, spentUsd, raisedUsd, pausedMailed, inject, urgentHuman?, urgentExtra?}` → `{run}` or
 *   `{skip}`. `run.env` holds placeholders only; `run.secrets` (`[{host, header, value}]`: the model credential, the
 *   run's Context grant, the environment's network secrets and `extraSecrets`) go to Cloudflare's outbound intercepts,
 *   never into the container (`environment.js`). `run.environment` is the card's environment (`botEnvironment.cjs`):
 *   network, hosts, repos, setup and variables. A runner that does not say `inject: true` starts nothing.
 *   The control plane mints a short-lived grant for the bot's person, bound to this one bot (`/gateway/bots/run-grant`,
 *   60 minutes, like a Tex job's). The gateway then reads, as that person: the bot's card (it
 *   must be theirs and say `runs_on: cloudflare` with a harness v1 can start), today's spend against its daily limit,
 *   and its credential, opened from the vault here and handed to this run alone. Nothing is kept: no credential is in
 *   the runner's Durable Object, and the grant ends with the run. A bot at its limit is paused, and its person is
 *   mailed once a day, by the bot, in its own mail. The run's `secrets` (header values for the runner's outbound
 *   intercept, such as the bots' GitHub App token, `github.js`) and its non-secret `gitIdentity` come with it; a
 *   secret is never in `env`.
 *   A bot held to a computer that is away is started too, when its card has that backup (`cloudBackup.js`).
 *   `helper: true` asks for the box of a bot that runs on Tex, for the helpers Tex starts in it, and nothing else does.
 * - `POST /runner/end` `{workspaceId, bot, owner, grants?}` → `{ok}`: the run's grants expire now. `grants` are the
 *   `run.grant` of its start and of each refresh: the token's SHA-256, which names it and opens nothing. With
 *   no `grants`, all the bot's end.
 * - `POST /runner/spend` `{workspaceId, bot, owner, usd, key}` → `{ok}`: what a helper's box spent since its last report,
 *   counted with what the bot spends on Tex (`spend.js`). `ok: false` was not counted; the same `key` counts once.
 * - `POST /runner/use` `{workspaceId, bot, owner, key, use}` → `{ok}`: what one model answer in a box used, counted on its
 *   projects and never on the limit (`spend.js` `countBoxUse`).
 * - `POST /runner/transcript` `{workspaceId, bot, owner, botName, harness, model, startedAt, endedAt, exit, asks,
 *   events}` → `{ok, path}` or `{skip}`: the run's visible transcript, scrubbed again here and saved as the bot at
 *   `bots/<owner>/<bot>/sessions/<UTC timestamp>.md` beside its card (`botTranscript.cjs`). A grant is minted for the
 *   write and checked against the card as a start's is, and it ends when the write is done.
 *
 * - `POST /runner/alert` `{workspaceId, bot, owner, botName, why, words}` → `{ok}` or `{skip}`: the bot's health turned
 *   bad (`infra/bot-runner/src/health.js`), and its person is mailed as the bot, once a day per problem (`alert.js`).
 *   A grant is minted and the card checked as a start's is, and it ends when the mail is sent.
 * - `POST /runner/state`: how the bot is doing, for Agent Mail (`state.js`).
 *
 * The runner is trusted with ids it was handed by a workspace object (`deliver.js`); every one is checked again here
 * against what the grant can see, so a wrong owner or bot name starts nothing.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import botTranscript from "../../../../packages/shared/src/botTranscript.cjs";
import modelClasses from "../../../../packages/shared/src/modelClasses.cjs";
import { readOffer } from "./openRouterCatalog.js";
import { createControlPlane, sha256Hex } from "../controlPlane.js";
import { actorFor } from "../context/identity.js";
import { json } from "../http/responses.js";
import { attachLinkCalls } from "../http/routing.js";
import { ownFoldersOf } from "../privacy/engine.js";
import { bindBot } from "../mail/boundBot.js";
import { resolveSession, storeForSession } from "../session.js";
import { callToolForSession } from "../tools/session.js";
import { alertShaped, sendAlert } from "./alert.js";
import { keepState, MAX_STATE_BODY_BYTES, RUNNER_STATE_PATH } from "./state.js";
import { runnerCard } from "./cards.js";
import { backupNow } from "./cloudBackup.js";
import { mayHaveReadOwnFolder, ownFolderOfRun } from "./ownFolder.js";
import { noticeToManager, noticeToPerson } from "./notices.js";
import { unifiedInbox } from "./unified.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { openAntigravity } from "./agyVault.js";
import { openCredential } from "./credential.js";
import { environmentOf, injectionOf } from "./environment.js";
import { harnessOf } from "./harnesses.js";
import { openNetworkSecrets } from "./networkSecrets.js";
import { vaultFor } from "./workspaceEnvironments.js";
import { ENVIRONMENT_HARNESSES, environmentSignInsOn, ownSignInPresent, restEnvironmentAccount, validAccount } from "./environmentSignIns.js";
import { gitIdentityOf, githubSecrets } from "./github.js";
import { cardOnOurModels, heldForTex, helpersBoxOn } from "./onTex.js";
import { helperOfClient } from "./runClient.js";
import { chooseSignIn } from "./signInSteps.js";
import { botSpentHere, botsTotalHere, countBotSpend, countBoxUse } from "./spend.js";
import { boxPropsOf } from "./texBotCard.js";

const { isOpenRouterId, money, paidByKey, runSettings, runsOnCloudflare, modelOf, providerOf, fallbacksOf } = botRunner;
const { modelClassesOf } = modelClasses;
const { sessionPathOf, transcriptMarkdown } = botTranscript;

export const RUNNER_START_PATH = "/runner/start";
export const RUNNER_END_PATH = "/runner/end";
export const RUNNER_SPEND_PATH = "/runner/spend";
export const RUNNER_USE_PATH = "/runner/use";
export const RUNNER_TRANSCRIPT_PATH = "/runner/transcript";
export const RUNNER_ALERT_PATH = "/runner/alert";

const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HANDLE = /^@?[a-z0-9][a-z0-9-]{0,39}$/i;
const MAX_BODY_BYTES = 2048;
/** A transcript's events are cut to fit inside this by the runner (`infra/bot-runner/src/transcript.js`). */
const MAX_TRANSCRIPT_BODY_BYTES = 200000;

async function bodyOf(request, max) {
  const text = await request.text();
  if (text.length === 0 || text.length > max) return null;
  try {
    const body = JSON.parse(text);
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    if (typeof body.workspaceId !== "string" || body.workspaceId === "" || body.workspaceId.length > 64) return null;
    if (typeof body.bot !== "string" || !BOT.test(body.bot) || typeof body.owner !== "string" || !HANDLE.test(body.owner)) return null;
    return body;
  } catch {
    return null;
  }
}

const skip = (reason, extra = {}) => json({ skip: reason, ...extra });

/** The run's own tokens as its runner names them, by hash: undefined when it names none, null when malformed. */
const TOKEN_HASH = /^[0-9a-f]{64}$/;
function namedGrants(body) {
  if (body.grants === undefined) return undefined;
  const good = Array.isArray(body.grants) && body.grants.length > 0 && body.grants.length <= 8 && body.grants.every((each) => typeof each === "string" && TOKEN_HASH.test(each));
  return good ? body.grants : null;
}

/** Extra runs a day past the daily cap for a person's urgent mail (SUPA-267 decision 1: bounded at 30). */
export const URGENT_EXTRA_RUNS = 30;

/** The runner asks for a run past the cap only for a person's waking line, with today's count of such runs. */
export function urgentExempt(body) {
  return body?.urgentHuman === true && Number.isInteger(body.urgentExtra) && body.urgentExtra >= 0 && body.urgentExtra < URGENT_EXTRA_RUNS;
}

/**
 * The run's secrets beyond its model credential: header values the runner's outbound intercept adds to the
 * container's requests to one host, never put in the container's environment. Today the bots' GitHub App token
 * (`github.js`); `settings.repos`, when an environment names repositories, narrows it.
 */
export const defaultExtraSecrets =
  (fetcher = fetch) =>
  (_store, _card, settings, env) =>
    githubSecrets(env, { workspaceId: settings?.workspaceId, repos: settings?.repos, exact: settings?.unified === true, fetcher });

const SECRET_HOST = /^[a-z0-9.-]{1,253}$/;

/** Only well-formed `{host, header, value}` entries are handed on. */
function secretsOf(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((entry) => entry && typeof entry === "object" && typeof entry.host === "string" && SECRET_HOST.test(entry.host) && typeof entry.header === "string" && entry.header !== "" && typeof entry.value === "string" && entry.value !== "");
}

/** Pauses between bind tries (`BIND_RETRY_MS`). */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Waits before the second and third bind tries. A busy workspace object answers a bind with "could not be reached";
 * on a credential refresh that refusal ended the grant just minted, and minting had already replaced the running
 * token on its one row, so the run lost Context mid-way (Forge, 2026-12-24 15:12Z, HTTP 401 for the rest of its run).
 */
export const BIND_RETRY_MS = [500, 1500];

/** Binds as the bot, trying again only while the workspace could not be reached (or the call threw). */
export async function bindRetried(once, wait = sleep) {
  let bound = { error: "unbound" };
  for (let attempt = 0; attempt <= BIND_RETRY_MS.length; attempt += 1) {
    if (attempt > 0) await wait(BIND_RETRY_MS[attempt - 1]);
    bound = await Promise.resolve().then(once).catch(() => ({ error: "could not be reached", threw: true }));
    if (bound?.ok === true) return bound;
    const transient = bound?.threw === true || (typeof bound?.error === "string" && bound.error.includes("could not be reached"));
    if (!transient) return bound ?? { error: "unbound" };
  }
  return bound;
}

/** Waits before the second and third tries at a grant Context could not answer just then. */
export const GRANT_RETRY_MS = [500, 1500];

/** A control-plane failure that may pass: a 5xx (`connection_not_kept` is a 503) or no answer at all. Never a refusal, which is a 200 with no grant. */
const passing = (error) => error?.status >= 500 || (error?.name === "ControlPlaneError" && error.status === null);

/**
 * `{minted}`, or `{busy: true}` when Context could not answer. That is tried again, except a timeout, which has
 * already waited its full time. Any other failure reads as no grant.
 */
async function mintRunGrant(once, wait) {
  for (let attempt = 0; ; attempt += 1) {
    if (attempt > 0) await wait(GRANT_RETRY_MS[attempt - 1]);
    try {
      return { minted: await once() };
    } catch (error) {
      if (!passing(error)) return { minted: null };
      if (attempt >= GRANT_RETRY_MS.length || error.reason === "timed out") return { busy: true };
    }
  }
}

/** Serves the runner's calls. `controlPlane` is injectable for the tests. */
export async function serveRunnerGate(request, env, { controlPlane = createControlPlane(env), openStore = storeForSession, resolve = resolveSession, callTool = callToolForSession, findCard = runnerCard, openKey = openCredential, openGoogle = openAntigravity, openChatGPT, bind = bindBot, attach = attachLinkCalls, readNote = readNoteForGateway, openSecrets = openNetworkSecrets, ownPresent = ownSignInPresent, openEnvironmentKey, openEnvironmentChatGPT, openEnvironmentGoogle, fetcher = fetch, extraSecrets = defaultExtraSecrets(fetcher), openWorkspace, botSpent = botSpentHere, botsTotal = botsTotalHere, countSpend = countBotSpend, countUse = countBoxUse, wait = sleep, callWorkspace, standIn = backupNow, openOffer = readOffer } = {}) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const path = new URL(request.url).pathname;
  const body = await bodyOf(request, path === RUNNER_TRANSCRIPT_PATH ? MAX_TRANSCRIPT_BODY_BYTES : path === RUNNER_STATE_PATH ? MAX_STATE_BODY_BYTES : MAX_BODY_BYTES);
  if (body === null) return json({ error: "invalid_request" }, 400);
  if (path === RUNNER_STATE_PATH) return keepState(body, env, { openWorkspace });
  const owner = body.owner.replace(/^@/, "").toLowerCase();
  // What runs in a helpers' box holds a grant marked a helper's, never the bot's own (`runClient.js`).
  const where = { owner: `@${owner}`, bot: body.bot, ...(path === RUNNER_START_PATH && body.helper === true ? { helper: true } : {}) };
  if (path === RUNNER_SPEND_PATH) {
    const counted = await countSpend(env, body.workspaceId, { owner: where.owner, bot: body.bot, usd: body.usd, key: body.key }).then(() => true, () => false);
    log({ event: "helper_spend", workspaceId: body.workspaceId, bot: body.bot, counted });
    return json({ ok: counted });
  }
  if (path === RUNNER_USE_PATH) {
    return json({ ok: await countUse(env, body.workspaceId, { owner: where.owner, bot: body.bot, key: body.key, use: body.use }).then(() => true, () => false) });
  }
  if (path === RUNNER_END_PATH) {
    const grants = namedGrants(body);
    if (grants === null) return json({ error: "invalid_request" }, 400);
    let rested = false;
    if (body.rateLimited === true && environmentSignInsOn(env) && validAccount(body.environmentAccount) && ENVIRONMENT_HARNESSES.includes(body.harness)) {
      const endOpened = await openForBot(body, owner, where, env, { controlPlane, openStore, resolve, findCard, attach, wait }).catch(() => null);
      if (endOpened && !endOpened.skipped) {
        const picked = await environmentOf(endOpened.card, { store: endOpened.store, session: endOpened.session, readNote, env, callWorkspace }).catch(() => ({ skip: "no environment" }));
        if (!picked.skip && picked.environment?.name) {
          const outcome = await restEnvironmentAccount(vaultFor(endOpened.store, picked.environment.payer), picked.environment.name, body.harness, body.environmentAccount).catch(() => ({ ok: false }));
          rested = outcome.ok === true;
        }
        // The grant opened for this look is not the run's: it ends by itself, so the run's list keeps its bound.
        if (grants !== undefined) await controlPlane.botRunEnd(body.workspaceId, endOpened.mine).catch(() => null);
      }
    }
    const end = await controlPlane.botRunEnd(body.workspaceId, { ...where, ...(grants === undefined ? {} : { grants }) }).catch(() => null);
    // How many grants the run named (0: it named none, so all the bot's end), and what the control plane did. No hash.
    log({ event: "end", workspaceId: body.workspaceId, bot: body.bot, grants: grants?.length ?? 0, ended: end?.status ?? "failed", ...(body.rateLimited === true ? { rateLimited: true, rested } : {}) });
    // `failed`: the control plane didn't answer, so the grants may still be live and the runner can ask again.
    return json({ ok: true, ...(end === null ? { failed: true } : {}), ...(body.rateLimited === true ? { rested } : {}) });
  }
  if (path !== RUNNER_START_PATH && path !== RUNNER_TRANSCRIPT_PATH && path !== RUNNER_ALERT_PATH) return json({ error: "not_found" }, 404);
  if (path === RUNNER_ALERT_PATH && !alertShaped(body)) return json({ error: "invalid_request" }, 400);
  if (env?.CONTEXT_BOT_RUNNER !== "on") return skip("off");

  const opened = await openForBot(body, owner, where, env, { controlPlane, openStore, resolve, findCard, attach, wait });
  if (opened.skipped) return opened.skipped;
  const { grant, mine, store, session, end } = opened;
  let { card } = opened;
  if (path === RUNNER_ALERT_PATH) return json(await sendAlert(body, { store, session, card }, { controlPlane, callTool, bind, mine, owner, log }));
  if (path === RUNNER_TRANSCRIPT_PATH) return saveTranscript(body, { store, session, card }, { controlPlane, callTool, bind, mine, end });

  let onTex = { usd: 0, limitUsd: 0 };
  const boxSpend = () => botSpent(env, body.workspaceId, { owner: where.owner, bot: body.bot }, { box: true }).catch(() => null);
  // A bot whose computer is away, answered here meanwhile (`cloudBackup.js`).
  const backed = body.helper === true ? null : await standIn(env, { workspaceId: body.workspaceId, bot: body.bot, session, card });
  if (backed === "unread") return end("workspace busy");
  if (body.helper === true || backed !== null) {
    // A box for the helpers Tex starts (`infra/bot-runner/src/texHelpers.js`): only of a bot that runs on Tex.
    if (backed === null && (!cardOnOurModels(card) || !helpersBoxOn(session))) return end("not on tex");
    card = backed ?? { ...card, props: boxPropsOf(card.props) };
    // One day's limit for what runs in its box and what it spends on Tex. A count that can't be read is never nothing spent.
    const counted = await boxSpend();
    if (counted === null) return end("workspace busy");
    onTex = counted;
  } else {
    // A bot on Tex's system is answered there, so the box starts nothing for it (`onTex.js`).
    const held = await heldForTex(card, session, env);
    if (held !== null) return end(held);
  }
  const primary = runSettings(card.props);
  const primaryAdapter = harnessOf(primary.harness);
  if (!primaryAdapter) return end("self-hosted");
  const cloud = runsOnCloudflare(card.props);
  // What the card's own harness can't run on falls back to, in its ranked order (`fallbacksOf`): the card's
  // `fallbacks:` list, or else its one `fallback:` (Codex for Antigravity by default and for another harness when its
  // card asks, or Claude Code for a Codex card that says `fallback: claude`).
  const backups = cloud ? fallbacksOf(card.props) : [];
  const backup = backups[0] ?? null;
  const ready = (adapter) => !adapter.preflight || adapter.preflight({ body, session, env, cloud });
  const primaryReady = ready(primaryAdapter);
  if (!primaryReady && !backup) return end(primaryAdapter.unavailable);
  if (card.props?.paused === "true") return end("paused");
  if (!cloud) return end(card.props?.runs_on === "cloudflare" && card.props.harness === primary.harness
    ? primaryAdapter.unavailable ?? "self-hosted" : "self-hosted");
  // A runner from before injection would put the credentials in the container's environment: it starts nothing.
  if (body.inject !== true) return end("old runner");
  // The larger, not the sum: what the box spent is in both counts, and the runner's also has its runs from before a move.
  const spent = Math.max(Number.isFinite(body.spentUsd) ? body.spentUsd : 0, onTex.usd);
  const raised = Number.isFinite(body.raisedUsd) ? body.raisedUsd : 0;
  // A Raise is kept by the runner, or for a bot on Tex in the count's own limit: whichever has it.
  const limitUsd = Math.max(primary.dailyLimit + raised, onTex.limitUsd);
  // What all the bots may still spend together today, for a bot paid by a key. One that can't be read starts nothing.
  // A going run (it says its `step`) keeps its keys: without them it would go on spending and could save nothing.
  const total = !paidByKey(card.props) || body.step !== undefined ? null : await botsTotal(env, body.workspaceId, { owner: where.owner, bot: body.bot }).catch(() => undefined);
  if (total === undefined) return end("workspace busy");
  const over = spent >= limitUsd || (total !== null && total.leftUsd <= 0);
  // SUPA-267 decision 1 (Seyi, 2026-12-20): a run started for a person's urgent line goes past the daily cap, at most
  // URGENT_EXTRA_RUNS times a day per bot. The runner counts those runs in its own ledger; a refresh of one counts once.
  const exempt = over && urgentExempt(body);
  if (exempt) log({ event: "limit_exempt_urgent", workspaceId: body.workspaceId, bot: body.bot, extra: body.urgentExtra });
  if (over && !exempt) {
    const mailed = body.pausedMailed === true || await mailPause(store, session, card, { workspaceId: body.workspaceId, bot: body.bot, spent, limitUsd, owner, manager: pauseManager(card, owner), totalUsd: spent < limitUsd ? total.totalUsd : null }, { callTool, bind }).catch((error) => log({ event: "pause_mail_failed", workspaceId: body.workspaceId, bot: body.bot, why: error?.message ?? "threw" }) ?? false);
    return end("limit", { paused: true, limitUsd, mailed });
  }

  // Resolve the authorized environment before choosing a harness credential.
  const picked = await environmentOf(card, { store, session, readNote, env, callWorkspace });
  if (picked.skip) return end(picked.skip, picked.why ? { why: picked.why } : {});
  const environment = picked.environment;

  // The runner says `fallback: true` while the card's own harness rests after a failed or limited run: it moves to the
  // end, after the ranked fallbacks. Otherwise the card's own harness goes first, then the fallbacks in their order.
  // A runner that rests each sign-in by itself says `resting` instead (`signInSteps.js`).
  const carded = backups.length === 0 ? [primary] : body.fallback === true || !primaryReady ? [...backups, ...(primaryReady ? [primary] : [])] : [primary, ...backups];
  // An applied usage plan re-orders that chain (SUPA-240, flag `finance.usage-pools`). Never on a refresh: a going run
  // keeps the sign-in and model it started on.
  const assignment = body.step === undefined ? await usageAssignmentFor({ store, session, readNote, bot: body.bot }) : null;
  const planned = orderForPlan({ order: carded, primary, assignment, resting: body.fallback === true || !primaryReady });
  const environmentSignIns = environment !== null && environmentSignInsOn(env);
  const chosen = await chooseSignIn({ order: planned.order, primary: planned.primary, prefer: planned.prefer, primaryReady, ready, body, store, card, env, fetcher, environment: environmentSignIns ? environment.name : null, environmentStore: vaultFor(store, environment?.payer),
    openers: { openKey, openGoogle, openChatGPT, ownPresent, openEnvironmentKey, openEnvironmentChatGPT, openEnvironmentGoogle }, limitUsd, log });
  if (chosen.refused) return end(chosen.refused.reason, chosen.refused.extra);
  const { settings, adapter, credential, signIn, step, more } = chosen;
  const fellBack = settings.harness !== primary.harness;
  // Any model OpenRouter lists, read live: who may serve it and at what price, or no run (`openRouterCatalog.js`).
  let offer = null;
  if (settings.billing === "openrouter-key") {
    if (body.openRouter !== true) return end("old runner");
    // A card's line can be any words, so nothing but a model's name starts a run. One edited so mid-run stops no renewal.
    if (!isOpenRouterId(settings.model) && body.step === undefined) return end("no model");
    // A going run keeps the companies and price it started with (`infra/bot-runner/src/refresh.js`), so renewing its other
    // keys never waits on OpenRouter: this one names nobody, and the runner doesn't use it.
    offer = body.step !== undefined ? { id: settings.model, private: true, hosts: [], context: Infinity } : await openOffer(settings.model, fetcher).catch(() => undefined);
    if (offer === undefined) {
      log({ event: "openrouter_unread", workspaceId: body.workspaceId, bot: body.bot });
      return end("models unread");
    }
    if (offer === null) return end("no model");
  }
  // What this run writes is signed as the bot, not as its person's app.
  const bound = await bindRetried(() => bind(store, { bot: body.bot, name: card.name }), wait);
  // A workspace still unreachable after the retries is busy, not a sign-in the person can fix.
  const unreached = bound.threw === true || String(bound.error ?? "").includes("could not be reached");
  if (bound.ok !== true) return end(unreached ? "workspace busy" : "not bound", { limitUsd });

  const networkSecrets = environment === null ? [] : await openSecrets(vaultFor(store, environment.payer), environment.name).catch(() => []);
  // The managed fleet gets only the selected repositories, independent of model.
  // Preserve the original installation policy outside the unified fleet.
  const unified = unifiedInbox(env, session.workspaceSlug);
  const hasRepos = Array.isArray(environment?.repos) && environment.repos.length > 0;
  const extra = unified && !hasRepos ? [] : secretsOf(await Promise.resolve()
    .then(() => extraSecrets(store, card, { ...settings, unified, repos: environment?.repos, workspaceId: session.workspaceId }, env))
    .catch(() => []));
  if (unified && hasRepos && !["github.com", "api.github.com"].every(host =>
    extra.some(s => s.host === host && s.header === "Authorization") &&
    !networkSecrets.some(s => s.host?.toLowerCase() === host))) return end("repository unavailable");
  const injected = injectionOf({ credential: offer === null ? credential : { ...credential, offer }, adapter, model: settings.model, grant, env, networkSecrets, extra: Array.isArray(extra) ? extra : [] });

  const environmentAccount = signIn === "environment" && typeof credential.account === "string" ? credential.account : null;
  const environmentHealthyPeers = signIn === "environment" && credential.hasOtherHealthy === true;
  // What its person calls that sign-in (`accounts:` in the environment's note), for the runner's log and its kept days.
  const accountLabel = environment?.accounts?.[step] ?? null;
  log({ event: "start", workspaceId: body.workspaceId, bot: body.bot, harness: settings.harness, fallback: fellBack, signIn, more, ...(environmentAccount ? { environmentAccount } : {}), ...(accountLabel ? { accountLabel } : {}), ...(planned.prefer ? { usagePool: assignment.pool } : {}), model: offer !== null && !isOpenRouterId(settings.model) ? null : settings.model, billing: settings.billing, ...(offer === null || body.step !== undefined ? {} : { privateHosts: offer.private }), environment: environment?.name ?? null, secrets: injected.secrets.length });
  const trial = hasRepos && !fellBack && backed === null && settings.harness === "claude-code"
    ? await trialFor({ session, body, card, unified, now: Date.now() }) : null;
  // Helpers and backups already read this with the day's spend. A standalone box keeps its own ledger.
  const { agentCacheFloor } = (body.helper || backed !== null ? onTex : await boxSpend()) ?? {};
  return json({
    run: {
      ...(agentCacheFloor == null ? {} : { agentCacheFloor }),
      ...(trial ? { checkoutTrial: trial } : {}),
      // Decide again at launch so a queued batch follows a fleet switch or rollback.
      unified,
      // Which grant this is, for the runner to name when the run ends: the token's hash, never the token.
      grant: mine.grants[0],
      model: settings.model,
      harness: settings.harness,
      ...(offer === null ? {} : { price: offer.price ?? null }),
      // Started on the card's fallback rather than its own harness; or, on its own harness, one to fall back to.
      ...(fellBack ? { fallback: true } : backup !== null ? { backup: true } : {}),
      ...(environmentAccount ? { environmentAccount, environmentHealthyPeers } : {}),
      // The one sign-in this run is on, which the runner rests by itself, and whether another one is ready after it.
      step,
      more,
      ...(accountLabel ? { accountLabel } : {}),
      ...adapter.auth?.(credential),
      helperLimit: settings.helperLimit,
      // Each helper keeps a note the bot's panel shows, unless the card says `helper_notes: off`.
      helperNotes: card.props?.helper_notes !== "off",
      // SUPA-325: the bot's main session only answers and hands out work (`infra/bot-runner/src/coordinator.mjs`).
      coordinator: card.props?.coordinator === "on",
      // SUPA-317: light helpers and heavy slots in the box, unless the `runner.helper-classes` flag is off for the person.
      helperClasses: flagOn(session, "runner.helper-classes"),
      // Minutes the box stays running after the run for the next one (the card's warm_minutes; 0 is off).
      warmMinutes: settings.warmMinutes,
      // The small, medium and large models this run's helpers start on, by the class its orchestrator gives each group.
      modelClasses: modelClassesOf(card.props, { harness: settings.harness, model: settings.model, provider: settings.harness === "codex" ? "openai" : providerOf(settings.billing), modelOf }),
      limitUsd,
      ...(exempt ? { urgentExtra: true } : {}),
      cardPath: card.path,
      botName: card.name,
      mcpUrl: `${String(env?.PUBLIC_ORIGIN ?? "https://mcp.context.lc").replace(/\/+$/, "")}/mcp`,
      // Placeholders only: the values are in `secrets`, which the runner hands to Cloudflare's outbound intercepts.
      env: injected.env,
      secrets: injected.secrets,
      environment: environment === null ? null : { network: environment.network, hosts: environment.hosts, repos: environment.repos, setup: environment.setup, variables: environment.variables },
      gitIdentity: gitIdentityOf(env, card.name),
    },
  });
}

/**
 * A grant for the bot's person, bound to this bot, the session and store it opens, and the bot's card, checked as
 * theirs; or `{skipped}`, the answer to give. Every refusal after the grant is minted ends it. `mine` names this one
 * grant to `botRunEnd`, so ending it leaves the bot's other runs alone. `where.helper` asks for a helper's grant, and one
 * that comes back without the mark (a control plane from before it) is ended, never handed out.
 */
export async function openForBot(body, owner, where, env, { controlPlane, openStore, resolve, findCard, attach, wait = sleep }) {
  const botName = typeof body.botName === "string" && body.botName.trim() !== "" ? body.botName.trim().slice(0, 64) : body.bot;
  const { minted, busy } = await mintRunGrant(() => controlPlane.botRunGrant(body.workspaceId, { ...where, botName }), wait);
  // Not "no grant": that mails the person to check their access and the card. The runner keeps the work and tries again.
  if (busy) {
    log({ event: "skip", reason: "grant unavailable", workspaceId: body.workspaceId, bot: body.bot });
    return { skipped: skip("workspace busy") };
  }
  const grant = minted?.grant ?? null;
  if (grant === null || typeof grant.accessToken !== "string") return { skipped: skip("no grant") };
  const mine = { ...where, grants: [await sha256Hex(grant.accessToken)] };
  const end = (reason, extra) => {
    void controlPlane.botRunEnd(body.workspaceId, mine).catch(() => null);
    log({ event: "skip", reason, workspaceId: body.workspaceId, bot: body.bot });
    return skip(reason, extra);
  };

  let session;
  let store;
  // `resolveSession` turns every control-plane failure into a 401, so the failure itself is kept to tell busy from refused.
  let unanswered = null;
  const watched = Object.create(controlPlane);
  watched.resolveSession = async (...args) => {
    try {
      return await controlPlane.resolveSession(...args);
    } catch (error) {
      unanswered = error;
      throw error;
    }
  };
  const open = async (ownFolder) => {
    session = await resolve(grant.accessToken, null, watched, null, { ownFolder });
    if (session.workspaceId !== (typeof grant.workspaceId === "string" ? grant.workspaceId : body.workspaceId)) return "wrong workspace";
    if (where.helper === true && helperOfClient(session.actorClientId) !== body.bot) return "not marked";
    store = await openStore(session, env, controlPlane);
    // The tree's facts and listing, as a tool call's store has them (`http/requestStore.js`): without them no card's
    // front matter can be read, and every bot reads as no one's.
    attach(store, session, controlPlane, env);
    store.actor = actorFor(session);
    // The control plane minted this grant for `owner` and no one else, so that handle is the session's person. A session
    // the person object resolves carries no personal workspace to read the name from, and without it no card is theirs.
    if (store.actor.name === null) store.actor.name = `@${owner}`;
    return null;
  };
  try {
    const wrong = await open(true);
    if (wrong !== null) return { skipped: end(wrong) };
  } catch (error) {
    return { skipped: end(passing(unanswered ?? error) ? "workspace busy" : "no session") };
  }

  let card = null;
  let threw = false;
  const trace = {};
  try {
    card = await findCard(store, body.bot, trace);
  } catch {
    threw = true;
  }
  if (card === null || !card.mine || card.owner.replace(/^@/, "") !== owner) {
    // Which check failed, never a path or a name: no card, a card read as another person's, or one naming another owner.
    log({ event: "not_their_bot", workspaceId: body.workspaceId, bot: body.bot, why: threw ? "threw" : card === null ? "no_card" : !card.mine ? "not_mine" : "owner", ...counts(trace) });
    // A card that could not be read (a busy workspace object) is not another person's: the run waits and tries again.
    return { skipped: end(threw ? "workspace busy" : "not their bot") };
  }
  // Whether it reads what is private in its bot's own folder (`ownFolder.js`): decided here, by the card that starts it.
  const own = await ownFolderOfRun({ store, session, card, until: grant.expiresAt });
  if (own.refused) {
    log({ event: "not_their_bot", workspaceId: body.workspaceId, bot: body.bot, why: own.refused });
    return { skipped: end(own.refused === "own_unread" ? "workspace busy" : "not their bot") };
  }
  if (!own.holds && ownFoldersOf(session.grantedGroups).length > 0) {
    try {
      const wrong = await open(false);
      if (wrong !== null) return { skipped: end(wrong) };
    } catch (error) {
      return { skipped: end(passing(unanswered ?? error) ? "workspace busy" : "no session") };
    }
  }
  return { grant, mine, store, session, card, end };
}

/** A run's events with what each tool answered left out: which tools it used, and which failed, stay. */
const withoutResults = (events) => (Array.isArray(events) ? events.map((event) => (event?.who === "tool" ? { ...event, result: "" } : event)) : []);

/** A run's diagnostics with its helpers' own error output left out: how many ran and how many failed stay. */
const withoutHelperOutput = (diagnostics) =>
  diagnostics?.helpers && typeof diagnostics.helpers === "object" ? { ...diagnostics, helpers: { ...diagnostics.helpers, failures: undefined, toolFailures: undefined } } : diagnostics;

/**
 * The run's transcript, scrubbed (again) and written as the bot beside its card. The path comes from the card, never
 * from the runner, and the grant minted for the write ends either way. A run on a lent computer is written by the
 * same writer (`machineRunGate.js`).
 */
export async function saveTranscript(body, { store, session, card }, { controlPlane, callTool, bind, mine, end }) {
  const startedAt = Number.isFinite(body.startedAt) ? body.startedAt : Date.now();
  const path = sessionPathOf(card.path, startedAt);
  if (path === null) return end("no folder");
  // The transcript is read by everyone the card's folder is shared with, and what a tool answered, or a helper's own
  // error output, may quote a private note.
  const quiet = await mayHaveReadOwnFolder({ store, session, bot: body.bot });
  const content = transcriptMarkdown({
    botName: card.name,
    harness: typeof body.harness === "string" ? body.harness : "claude-code",
    model: typeof body.model === "string" ? body.model : "",
    startedAt,
    endedAt: Number.isFinite(body.endedAt) ? body.endedAt : Date.now(),
    exit: Number.isInteger(body.exit) ? body.exit : null,
    diagnostics: quiet ? withoutHelperOutput(body.diagnostics) : body.diagnostics,
    sessionDiagnostics: !quiet && flagOn(session, "runner.session-diagnostics"),
    asks: Array.isArray(body.asks) ? body.asks.slice(0, 100) : [],
    events: quiet ? withoutResults(body.events) : Array.isArray(body.events) ? body.events : [],
  });
  let saved = false;
  try {
    const bound = await bind(store, { bot: body.bot, name: card.name }).catch(() => ({ error: "unbound" }));
    if (bound.ok === true) {
      const answer = await callTool({ name: "write", arguments: { action: "save", args: { path, content } } }, store, session);
      saved = answer?.isError !== true;
    }
  } catch {
    saved = false;
  }
  await controlPlane.botRunEnd(body.workspaceId, mine).catch(() => null);
  log({ event: "transcript", workspaceId: body.workspaceId, bot: body.bot, saved, events: Array.isArray(body.events) ? body.events.length : 0 });
  return saved ? json({ ok: true, path }) : skip("not saved");
}

/**
 * The bot manager who also hears of a pause (SUPA-313): the card's `reports_to`, a mail name or the name
 * people use (`Mr Beast`; `noticeToManager` finds its card). Never the owner twice. Null when there is none to tell.
 */
export function pauseManager(card, owner) {
  const raw = card?.props?.reports_to;
  const name = typeof raw === "string" ? raw.trim().replace(/^@/, "").toLowerCase() : "";
  return name !== "" && name.length <= 80 && name !== owner ? name : null;
}

/** Cloud bot cards with no `daily_limit`, for a person to follow up. Reads only; changes no card. */
export function cardsWithoutLimit(cards) {
  return cards.filter((card) => card?.props?.runs_on === "cloudflare" && !String(card.props.daily_limit ?? "").trim()).map((card) => card.path);
}

/**
 * The bot tells its person, and its manager when its card names one, that it stopped at its limit (`notices.js`). Once a
 * day; best effort. One failed notice never stops the other, and each is logged with the mail step's own reason.
 * Answers whether the person's own was written: the runner tries again when it was not.
 */
export async function mailPause(store, session, card, { workspaceId, bot, spent, limitUsd, owner, manager = null, totalUsd = null }, { callTool, bind }) {
  await bind(store, { bot, name: card.name }).catch(() => null);
  const to = { store, session, callTool };
  // At the total for every bot, raising this one's limit would start nothing.
  const together = totalUsd !== null;
  const topic = together ? "Paused: the bots' total for today is used up" : "Paused at my daily limit";
  const paused = together ? `I've paused: all the bots together reached their ${money(totalUsd)} total for today.` : `I've paused: I spent ${money(spent)} of my ${money(limitUsd)} limit today.`;
  const raise = together ? "raise `daily_total` in the front matter of the Bots folder's about.md, then open my panel on the Bots page and press Raise for today" : "open my panel on the Bots page and press Raise for today";
  const text = `${paused} You don't need to do anything if my work can wait: I start again after midnight ET. To let me go on now, ${raise}.`;
  const failed = [];
  const owed = await noticeToPerson(to, card, owner, { text, topic });
  if (owed !== null) failed.push(`${owner}: ${owed}`);
  if (manager !== null) {
    const told = `${paused} I start again after midnight ET, or sooner if @${owner} raises ${together ? "the bots' total" : "my limit for today"}. If work I owe can't wait, please give it to someone else.`;
    const refused = await noticeToManager(to, card, bot, manager, { text: told, topic });
    if (refused !== null) failed.push(`${manager}: ${refused}`);
  }
  if (failed.length > 0) log({ event: "pause_mail_failed", workspaceId, bot, why: `pause mail not delivered to ${failed.join("; ")}` });
  else log({ event: "pause_mail", workspaceId, bot, mailed: true });
  return owed === null;
}

/** Ids and reasons only: never a token, a key or a card's text. */
/** The card lookup's counts and yes/no answers only (`cards.js` `runnerCard`), for the log. */
function counts(trace) {
  const out = {};
  for (const key of ["speakers", "listed", "paths", "facts", "cards"]) if (typeof trace[key] === "number" || typeof trace[key] === "boolean") out[key] = trace[key];
  return out;
}

function log(fields) {
  try {
    console.log(JSON.stringify({ event: "bot_runner_gate", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}

// A single opt-in. Pin the authenticated workspace, validated owner, bot and card together with
// a one-use marker. The public build contains no names. The marker alone grants nothing.
const TRIAL_SCOPE = "b4b24ef1a893b404661aa9eba3bd01defd50a81d77a8e22d1fb0583c34b5b851";
export async function trialFor({ session, body, card, unified, now }, scope = TRIAL_SCOPE) {
  const p = card?.props;
  const until = Date.UTC(2026, 11, 30, 12);
  if (!Number.isSafeInteger(now) || now < Date.UTC(2026, 11, 29, 19, 12) || now >= until ||
      unified !== true || body.helper || !session.workspaceId || session.workspaceId !== body.workspaceId ||
      !session.workspaceSlug || !body.bot || !body.owner || !card?.mine ||
      p?.runs_on !== "cloudflare" || p.system !== "runner" || p.only_my_computers !== "on" ||
      p.harness !== "claude-code" || typeof p.checkout_trial !== "string" || !/^[a-f0-9]{32}$/.test(p.checkout_trial)) return null;
  const owner = body.owner.replace(/^@/, "").toLowerCase();
  if (card.owner?.replace(/^@/, "") !== owner) return null;
  const identity = [session.workspaceSlug, owner, body.bot, card.path, p.checkout_trial];
  if (await sha256Hex(JSON.stringify(identity)) !== scope) return null;
  return { workspaceId: session.workspaceId, owner, bot: body.bot, until, approval: 2 };
}

/**
 * Changing a bot's main provider when it runs on its environment's logins (SUPA-361; brief
 * projects/backlog/bot-harness-shared-logins/brief.md). Behind the `bots.shared-harness` flag.
 *
 * The Harness setup tests and switches with the same login a run would use: `chooseSignIn` picks it through the
 * environment's real openers, never a second copy of the chain. A shared-login test result lives in one sealed,
 * tokenless vault slot per bot, naming the login (environment, harness, account slot), when it was connected and the
 * card revision it tested; reconnecting or disconnecting that login or editing the card makes it unusable. A switch
 * writes the card once, moving the old main to the front of `fallbacks:` when the card has that line or the bot uses
 * shared logins only, and lists the future chain through the same providerSteps Run order reads.
 */

import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { flagOn } from "../flags.js";
import { noteProperties } from "../lists/properties.js";
import { setNoteProperty } from "../lists/setProperty.js";
import { deleteEntry, readMeta, writeEntry } from "../vault/entries.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { openAntigravity } from "./agyVault.js";
import { openCodex } from "./codexVault.js";
import { openCredential } from "./credential.js";
import { readNoteBody } from "./environment.js";
import {
  environmentLoginState,
  environmentSignInsOn,
  openEnvironmentAntigravity,
  openEnvironmentClaude,
  openEnvironmentCodex,
  ownSignInPresent,
} from "./environmentSignIns.js";
import { chooseSignIn } from "./signInSteps.js";
import { harnessOf } from "./harnesses.js";
import { vaultFor, withPayer } from "./workspaceEnvironments.js";
import { providerSteps, savedLogins } from "../botOrder/chain.js";

const { cardEnvironment, environmentPathOf, parseEnvironment } = botEnvironment;
const { CLAUDE_SIGN_IN, ANTIGRAVITY_SIGN_IN, runsOnCloudflare, runSettings, fallbacksOf, modelOf, MODELS, DEFAULT_CLAUDE_FALLBACK_MODEL, DEFAULT_MODEL, sharesAccounts } = botRunner;
/** The Anthropic models every shared Claude plan can run (the same catalogue the gateway offers own sign-ins). */
export const CLAUDE_PLAN_MODELS = Object.freeze(MODELS.filter((model) => model.provider === "anthropic").map((model) => model.id));
const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SHARED_FLAG = "bots.shared-harness";

/** The flag that turns the shared-login Harness path on. */
export function sharedHarnessOn(session) {
  return flagOn(session, SHARED_FLAG);
}

/** Provider ids as people, the app and order.js name them, by the harness that runs them. */
export const HARNESS_BY_PROVIDER = Object.freeze({ claude: "claude-code", codex: "codex", google: "antigravity" });
export const PROVIDER_BY_HARNESS = Object.freeze({ "claude-code": "claude", codex: "codex", antigravity: "google" });
export const PROVIDER_NAME = Object.freeze({ claude: "Claude Code", codex: "Codex", google: "Google" });
export const PROVIDER_PLAN = Object.freeze({ claude: "Claude", codex: "ChatGPT", google: "Google" });

function harnessOfProvider(provider) {
  return HARNESS_BY_PROVIDER[provider] ?? (Object.hasOwn(PROVIDER_BY_HARNESS, provider) ? provider : null);
}

/**
 * The card's environment, resolved through the same readable-note gate as `environmentOf` (environment.js): the note
 * must exist, be readable as the session and parse, or there is no environment. Null when the card names none or the
 * environment is absent, unreadable or invalid. Throws when the environment's owner cannot be read.
 */
export async function environmentOfCard({ props, path, store, session, env, readNote = readNoteForGateway, callWorkspace }) {
  const raw = cardEnvironment(props);
  if (typeof raw !== "string" || raw === "" || !environmentSignInsOn(env)) return null;
  const notePath = environmentPathOf(path, raw);
  if (notePath === null) return null;
  const body = await readNoteBody(readNote, store, session, notePath).catch(() => null);
  if (body === null) return null;
  const parsed = parseEnvironment(body, raw);
  if (parsed.error) return null;
  const resolved = await withPayer(parsed.environment, path, raw, { env, store, ...(callWorkspace ? { callWorkspace } : {}) });
  if (resolved === null) return null;
  return {
    name: parsed.environment.name,
    label: raw,
    payer: resolved.payer ?? null,
    environmentStore: vaultFor(store, resolved.payer),
  };
}

/** The bot's own and environment's saved logins, as facts only (never a token). */
export async function loginsOf({ store, bot, environment }) {
  return savedLogins(store, bot, environment?.name ?? null, environment?.payer);
}

function googleModelsOf(accounts) {
  const ids = [];
  for (const account of accounts) {
    for (const row of Array.isArray(account?.models) ? account.models : []) {
      if (typeof row?.id === "string" && !ids.includes(row.id)) ids.push(row.id);
    }
  }
  return ids;
}

/** Whether the Harness row can change this bot's main provider: it runs on Cloudflare on a plan, with a login. */
export function canChangeOf(props, logins) {
  if (!runsOnCloudflare(props)) return false;
  if (runSettings(props).billing !== CLAUDE_SIGN_IN) return false;
  const own = Object.values(logins.own).some(Boolean);
  const shared = Object.values(logins.shared).some((list) => Array.isArray(list) && list.length > 0);
  return own || shared;
}

/**
 * The shared-login part of `status`: counts per provider, whether own sign-ins exist, the environment and whether the
 * main provider can be changed. Never a token, an account slot or a provider account id.
 */
export function sharedStatusOf({ props, environment, logins }) {
  // Only a subscription-billed bot uses the shared-login Harness path; an API-key bot keeps its own path and UI.
  if (runSettings(props).billing !== CLAUDE_SIGN_IN) return {};
  const shared = {};
  for (const [provider, harness] of Object.entries(HARNESS_BY_PROVIDER)) {
    const accounts = Array.isArray(logins.shared?.[harness]) ? logins.shared[harness] : [];
    const healthy = accounts.filter((account) => account?.resting !== true).length;
    const restEnds = accounts.map((account) => account?.restingUntil).filter((at) => Number.isFinite(at));
    const nextAt = accounts.length > 0 && healthy === 0 && restEnds.length > 0 ? Math.min(...restEnds) : null;
    shared[provider] = {
      count: accounts.length,
      healthy,
      nextAt,
      ...(provider === "google" ? { models: googleModelsOf(accounts) } : provider === "claude" ? { models: CLAUDE_PLAN_MODELS } : {}),
    };
  }
  const own = {
    claude: logins.own?.["claude-code"] === true,
    codex: logins.own?.codex === true,
    google: logins.own?.antigravity === true,
  };
  return {
    shared,
    own,
    environment: environment?.label ?? null,
    canChange: canChangeOf(props, logins),
    claudeTarget: claudeModelFor(props),
  };
}

/** The real openers a run's gate gives `chooseSignIn`. */
const OPENERS = Object.freeze({
  ownPresent: ownSignInPresent,
  openKey: openCredential,
  openChatGPT: openCodex,
  openGoogle: openAntigravity,
  openEnvironmentKey: openEnvironmentClaude,
  openEnvironmentChatGPT: openEnvironmentCodex,
  openEnvironmentGoogle: openEnvironmentAntigravity,
});

/** The Claude model a switch to Claude uses: the last one the bot used, or the one it would use as a backup. */
export function claudeModelFor(props) {
  const current = runSettings(props);
  if (current.harness === "claude-code" && modelOf(current.model)?.provider === "anthropic") return current.model;
  const last = typeof props?.claude_model === "string" ? props.claude_model : null;
  if (last !== null && modelOf(last)?.provider === "anthropic") return last;
  const backup = fallbacksOf(props).find((each) => each.harness === "claude-code");
  if (backup && modelOf(backup.model)?.provider === "anthropic") return backup.model;
  return DEFAULT_CLAUDE_FALLBACK_MODEL;
}

/**
 * The Claude model a status answer reports as `previous`: today's saved claude_model (including a key-backed
 * OpenRouter or DeepSeek model) unless this subscription card has none yet, where the Claude backup/default applies.
 */
export function previousClaudeFor(props) {
  const current = runSettings(props);
  const saved = typeof props?.claude_model === "string" && props.claude_model !== "" ? props.claude_model : null;
  if (current.billing !== CLAUDE_SIGN_IN) return current.harness !== "claude-code" ? props.claude_model : current.model;
  if (current.harness === "claude-code") return current.model;
  return saved ?? claudeModelFor(props);
}

function targetSettings(props, harness, model) {
  const current = runSettings(props);
  const chosen = typeof model === "string" && model !== ""
    ? model
    : harness === "claude-code"
      ? claudeModelFor(props)
      : harness === "codex"
        ? DEFAULT_MODEL.openai
        : current.model;
  return { ...current, harness, model: chosen, billing: CLAUDE_SIGN_IN, plan: null };
}

/**
 * Pick the login for `provider` the way a run does, through `chooseSignIn`. `pinned` (`<harness>/<account>`) opens
 * that exact step for a switch and never chooses again. Returns chooseSignIn's answer.
 */
export async function chooseFor({ store, session, env, card, props, bot, provider, model, environment, pinned = null, fetcher = fetch }) {
  const harness = harnessOfProvider(provider);
  if (harness === null) return { refused: { reason: "no key", extra: {} } };
  const settings = targetSettings(props, harness, model);
  const body = { bot, codex: true, antigravity: true, ...(pinned === null ? {} : { step: pinned }) };
  const ready = (adapter) => !adapter.preflight || adapter.preflight({ body, session, env, cloud: true });
  const adapter = harnessOf(harness);
  return chooseSignIn({
    order: [settings],
    primary: settings,
    primaryReady: ready(adapter),
    ready,
    body,
    store,
    card: { props },
    env,
    fetcher,
    environment: environment?.name ?? null,
    environmentStore: environment?.environmentStore ?? store,
    openers: OPENERS,
    limitUsd: settings.dailyLimit,
    log: () => {},
  });
}

/** The plain words for a shared-login refusal, when no login could be opened. */
export function sharedRefusalWords({ provider, logins, person, operation }) {
  const harness = harnessOfProvider(provider);
  const accounts = Array.isArray(logins.shared?.[harness]) ? logins.shared[harness] : [];
  if (accounts.length === 0) {
    if (provider === "codex") return { message: person ? "Connect ChatGPT in the bot\u2019s Setup and try again." : "Connect ChatGPT using login-start with harness codex, then login-finish with the loginId." };
    if (provider === "claude") return { message: "Reconnect the previous Claude Code account first." };
    return { message: "Connect Google Antigravity first." };
  }
  const healthy = accounts.filter((account) => account?.resting !== true).length;
  if (healthy === 0) {
    const restEnds = accounts.map((account) => account?.restingUntil).filter((at) => Number.isFinite(at));
    return {
      message: `The shared ${PROVIDER_PLAN[provider]} logins have hit their limits.`,
      ...(restEnds.length > 0 ? { retryAt: Math.min(...restEnds) } : {}),
    };
  }
  if (provider === "codex" && operation === "models") return { message: "No supported models were available. Reconnect ChatGPT or check your plan." };
  if (operation === "test") return { message: "The test failed. Check access and usage limits. Your bot is unchanged." };
  return { message: `Couldn\u2019t open a shared ${PROVIDER_PLAN[provider]} login. Check it in Environment and try again.` };
}

/**
 * Whether the card's `fallbacks:` line names a provider. An empty line, or `none`, does not: naming one is what puts a
 * bot on its environment's accounts (`sharesAccounts`), so a switch must never be what writes the first.
 */
export function hasFallbackLine(props) {
  return sharesAccounts(props);
}

/**
 * Whether the card's `fallbacks:` line changes on a switch: cards whose line names a provider, and bots on shared logins only
 * (no sign-in of their own for any provider). Other bots' cards keep their backup lines.
 */
export function movesOldMainToBackup(props, sharedOnly) {
  return hasFallbackLine(props) || sharedOnly;
}

/**
 * The card's new `fallbacks:` list after moving the main provider to `targetHarness`, or null when it stays as is.
 * Reads the current backups through `fallbacksOf`, so a legacy `fallback:` line and Antigravity's implicit Codex
 * backup keep their place behind the old main.
 */
export function fallbackListAfter(props, targetHarness) {
  const current = runSettings(props);
  if (current.harness === targetHarness) return null;
  const kept = [PROVIDER_BY_HARNESS[current.harness]];
  const seen = new Set([current.harness, targetHarness]);
  for (const step of fallbacksOf(props)) {
    const harness = step?.harness;
    if (typeof harness !== "string" || seen.has(harness)) continue;
    const word = PROVIDER_BY_HARNESS[harness];
    if (word === undefined) continue;
    seen.add(harness);
    kept.push(word);
  }
  return kept;
}

export function switchedCardFor({ text, target, moves }) {
  const p = noteProperties(text);
  const current = runSettings(p);
  const changes = { harness: target.harness, model: target.model, billing: target.billing };
  if (target.harness === "codex" && current.harness === "claude-code") {
    changes.claude_model = current.model;
    changes.claude_billing = current.billing;
  }
  if (target.harness === "antigravity") {
    if (current.harness === "claude-code") {
      changes.claude_model = current.model;
      changes.claude_billing = current.billing;
    }
    if (current.harness === "codex") changes.codex_model = current.model;
    if (current.harness === "antigravity") {
      changes.previous_antigravity_account = p.antigravity_account ?? null;
      changes.previous_antigravity_model = current.model;
    }
    // A shared Google login saves no account id on the card; the gateway accepts none.
    if (target.shared === true) changes.antigravity_account = null;
    else if (typeof target.accountRef === "string" && target.accountRef !== "") changes.antigravity_account = target.accountRef;
  }
  let next = text;
  for (const [key, value] of Object.entries(changes)) {
    const written = setNoteProperty(next, key, value);
    if (written.error) return null;
    next = written.text;
  }
  if (moves) {
    const kept = fallbackListAfter(p, target.harness);
    if (kept !== null) {
      const written = setNoteProperty(next, "fallbacks", kept);
      if (written.error) return null;
      next = written.text;
    }
  }
  return next;
}

/** The future chain as the Harness screen lists it: `[{id, name, harness, model?}]`, main first. */
export async function triesAfter({ textAfter, store, bot, environment, logins, env, session }) {
  const after = noteProperties(textAfter);
  const settings = runSettings(after);
  const steps = await providerSteps({ props: after, bot, logins, environment: environment?.name ?? null, env, session });
  return steps.map((row, index) => {
    const id = PROVIDER_BY_HARNESS[row.harness];
    return { id, name: PROVIDER_NAME[id], harness: row.harness, ...(index === 0 ? { model: settings.model } : {}) };
  });
}

/**
 * What a passed test tells the screen about the coming switch: the chain as Run order will list it, and the facts of
 * the plain backup sentence. Computed on the card the switch would save, without writing anything.
 */
export async function previewTest({ text, props, target, sharedOnly, store, bot, environment, logins, env, session }) {
  const moves = movesOldMainToBackup(props, sharedOnly);
  const after = switchedCardFor({ text, props, target, moves });
  let tries = null;
  if (after !== null) {
    tries = await triesAfter({ textAfter: after, store, bot, environment, logins, env, session }).catch(() => null);
  }
  return { ...testWordsOf(props, sharedOnly, target.harness), tries };
}

/** The plain backup sentence's facts for a test answer: whether the card had the line, and whether it is shared-only. */
export function testWordsOf(props, sharedOnly, targetHarness) {
  const current = runSettings(props);
  return {
    tries: null,
    cardHadFallbacks: hasFallbackLine(props),
    sharedOnly,
    oldMain: PROVIDER_BY_HARNESS[current.harness],
    newMain: PROVIDER_BY_HARNESS[targetHarness],
  };
}

/* ── One sealed, tokenless test-probe slot per bot ─────────────────────────────────────────────────────────── */

const userOf = (store) => (typeof store?.actor?.userId === "string" && store.actor.userId !== "" ? store.actor.userId : null);

async function probeIdOf(store, bot) {
  const user = userOf(store);
  if (user === null || !BOT.test(bot ?? "")) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`shared-probe\n${user}\n${bot}`));
  const hex = Array.from(new Uint8Array(digest).slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `v${hex}`;
}

/** The bot's saved shared-login test probe, or null. Holds no token. */
export async function readSharedProbe(store, bot) {
  const user = userOf(store);
  const id = await probeIdOf(store, bot);
  if (user === null || id === null || !store?.encryptionKey) return null;
  const meta = await readMeta(store, store.encryptionKey, store.actor.workspaceId, id).catch(() => null);
  if (meta?.createdBy !== user || meta.sharedProbe?.bot !== bot) return null;
  const probe = meta.sharedProbe.probe;
  return probe !== null && typeof probe === "object" ? probe : null;
}

/** Save (or replace) the bot's single shared-login test probe. `probe` holds no token. */
export async function saveSharedProbe(store, bot, probe) {
  const user = userOf(store);
  const id = await probeIdOf(store, bot);
  if (user === null || id === null || !store?.encryptionKey) return null;
  const now = Date.now();
  const earlier = await readMeta(store, store.encryptionKey, store.actor.workspaceId, id).catch(() => null);
  const meta = {
    type: "secret",
    name: `${bot} shared-login test`,
    sites: [],
    fields: [],
    people: [user],
    createdBy: user,
    createdAt: Number.isFinite(earlier?.createdAt) ? earlier.createdAt : now,
    updatedAt: now,
    madeBy: "bot-runner",
    sharedProbe: { bot, version: crypto.randomUUID(), probe },
  };
  await writeEntry(store, store.encryptionKey, store.actor.workspaceId, { id, meta, secret: { fields: [] } });
  return probe.testId ?? null;
}

/** Remove the bot's shared-login test probe entry, or only when its testId matches. Best effort. */
export async function clearSharedProbe(store, bot, testId = null) {
  const user = userOf(store);
  const id = await probeIdOf(store, bot);
  if (user === null || id === null || !store?.encryptionKey) return;
  if (testId !== null) {
    const current = await readSharedProbe(store, bot).catch(() => null);
    if (current === null || current.testId !== testId) return;
  }
  const meta = await readMeta(store, store.encryptionKey, store.actor.workspaceId, id).catch(() => null);
  if (meta?.createdBy !== user || meta?.sharedProbe?.bot !== bot) return;
  await deleteEntry(store, id).catch(() => null);
}

/** Whether two reads of the same environment login are the same login: account slot, version and explicit connect time. */
export function sameLoginState(first, second) {
  if (first === null || first === undefined || second === null || second === undefined) return false;
  if (first.account !== second.account) return false;
  if (typeof first.version === "string" && first.version !== second.version) return false;
  if (Number.isFinite(first.connectedAt) && Number.isFinite(second.connectedAt) && first.connectedAt !== second.connectedAt) return false;
  return true;
}

/** The live environment login a shared probe names, or null when it is gone, disconnected or reconnected. */
export async function probeLoginState(store, environment, probe) {
  if (environment === null || typeof probe?.account !== "string") return null;
  const state = await environmentLoginState(environment.environmentStore, environment.name, probe.harness, probe.account).catch(() => null);
  if (state === null) return null;
  return sameLoginState({ account: probe.account, version: probe.version, connectedAt: probe.connectedAt }, state) ? state : null;
}

/** The probe a test operation saves: the card revision, the exact login used and when it was connected, no token. */
export function sharedProbeOf({ testId, revision, path, harness, model, environment, login, until }) {
  return {
    testId,
    revision,
    path,
    harness,
    model,
    billing: CLAUDE_SIGN_IN,
    provider: "shared",
    environment: environment?.name ?? null,
    account: login.account,
    connectedAt: login.connectedAt,
    version: login.version ?? null,
    until,
  };
}


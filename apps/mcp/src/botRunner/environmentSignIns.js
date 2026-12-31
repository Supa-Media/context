/**
 * An environment's model sign-ins (SUPA-300, `projects/environment-model-signins/brief.md`; extended for multi-account
 * pooling): zero, one, or many Claude, ChatGPT (Codex), and Antigravity (Google) sign-ins per environment, which every bot of the same
 * person whose card picks that environment may run on when it has no sign-in of its own for that harness.
 *
 * Each account slot is sealed in the person's workspace vault like a bot's own (`credential.js`, `codexVault.js`) and
 * like an environment's network secrets (`networkSecrets.js`): its sealed meta names the environment, the harness and
 * the account slot id (`runnerEnvironment`) and the person who saved it (`createdBy`), and only an entry the asking
 * person saved, in this workspace's vault, for this environment and harness, is ever listed, opened, replaced, rested or
 * disconnected. Legacy v1 entries without `runnerEnvironment.account` are read transparently as slot `account-1`. A
 * bot's own entries never match here (they carry `runner.bot` or `codex.bot`), and these never match a bot's own
 * lookups.
 *
 * A card with a `fallbacks:` list uses these first (`signInSteps.js`). On any other the bot's own sign-in goes first: an
 * environment's is used for a harness only when the bot has none of its own for it. One that is there but does not open, has expired or pays the wrong way is not replaced by
 * the environment's; the run moves on to the next ranked harness instead.
 *
 * Within a harness, healthy (non-resting) accounts are spread deterministically by bot name so bots do not all pile
 * onto slot 1 while keeping cache/session affinity per bot. When an account hits a rate limit or rests, its resting
 * window is recorded per `(environment, harness, account)` in sealed metadata (never touching `version`, `codex.version`
 * or the secret, and refusing tombstoned entries) so runs automatically fail over to the next healthy account in the
 * same harness before falling back to the next harness in `fallbacks:`.
 *
 * Antigravity profiles are isolated on disk under the locked-down `agy` Linux user (`uid 1001`, `AGY_HOME` mode
 * `0700`, invoked only via `/usr/local/bin/agy-run`), so `BOT_USER` shell commands cannot read the restored profile.
 *
 * On by default; `CONTEXT_BOT_ENVIRONMENT_SIGN_INS=off` turns it off: runs use only each bot's own sign-ins, as
 * before, and the operations refuse. Nothing here migrates or writes a bot's own sign-in.
 */

import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { changeEntry, listMeta, newEntryId, readSecret, writeEntry } from "../vault/entries.js";
import { accounts as agyAccounts } from "./agyVault.js";
import { connection, openCodexEntry } from "./codexVault.js";
import { credentialShaped } from "./credential.js";

const { validName } = botEnvironment;
const { CLAUDE_SIGN_IN, CHATGPT_SIGN_IN, ANTIGRAVITY_SIGN_IN } = botRunner;

/** The harnesses an environment holds a sign-in for. */
export const ENVIRONMENT_HARNESSES = Object.freeze(["claude-code", "codex", "antigravity"]);
/** Default resting window for a rate-limited environment account (matches runner FALLBACK_MS). */
export const ENVIRONMENT_ACCOUNT_REST_MS = 3 * 60 * 60 * 1000;
/** And for one whose account check or renewal was only told "too many requests": that passes in about a minute. */
export const ENVIRONMENT_ACCOUNT_BUSY_MS = 60_000;
const DEFAULT_ACCOUNT = "account-1";
const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ACCOUNT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const TOKEN = (value) => typeof value === "string" && /^[!-~]{16,16384}$/.test(value);

/** Whether this deployment lets a bot use its environment's sign-ins. The kill switch is `off`. */
export function environmentSignInsOn(env) {
  return env?.CONTEXT_BOT_ENVIRONMENT_SIGN_INS !== "off";
}

/** Whether `account` is a valid slot id (lowercase letters, digits, hyphens, 1-40 chars). */
export function validAccount(account) {
  return typeof account === "string" && ACCOUNT.test(account);
}

const userOf = (store) => (typeof store?.actor?.userId === "string" && store.actor.userId !== "" ? store.actor.userId : null);
const scope = (store) => [store, store.encryptionKey, store.actor.workspaceId];
const harnessOk = (harness) => ENVIRONMENT_HARNESSES.includes(harness);
const accountOfEntry = (entry) => (validAccount(entry?.meta?.runnerEnvironment?.account) ? entry.meta.runnerEnvironment.account : DEFAULT_ACCOUNT);
const compareAccount = (a, b) => a.localeCompare(b, "en", { numeric: true });
const restingAt = (entry, now = Date.now()) => {
  const until = entry?.meta?.runnerEnvironment?.restingUntil;
  return Number.isFinite(until) && until > now;
};
const connectedAtOf = (entry) => {
  const connectedAt = entry?.meta?.runnerEnvironment?.connectedAt;
  if (Number.isFinite(connectedAt)) return connectedAt;
  return Number.isFinite(entry?.meta?.updatedAt) ? entry.meta.updatedAt : null;
};
const live = (entry) => entry !== null && entry !== undefined && entry.meta.runnerEnvironment.off !== true;

/** Deterministic 32-bit FNV-1a hash for spreading bots across accounts without async overhead. */
function hash32(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** This person's entries for `environment` and `harness`, newest first, tombstones included. */
async function entriesOf(store, environment, harness) {
  const user = userOf(store);
  if (user === null || !validName(environment) || !harnessOk(harness)) return [];
  const entries = await listMeta(...scope(store));
  return entries
    .filter(({ meta }) => meta?.createdBy === user && meta.madeBy === "bot-runner" && meta.runnerEnvironment?.environment === environment && meta.runnerEnvironment.harness === harness)
    .sort((a, b) => Number(b.meta.updatedAt ?? 0) - Number(a.meta.updatedAt ?? 0));
}

/** Latest entry per account slot (tombstones included), sorted by account id. */
function latestByAccount(entries) {
  const map = new Map();
  for (const entry of entries) {
    const account = accountOfEntry(entry);
    if (!map.has(account)) map.set(account, entry);
  }
  return [...map.entries()]
    .sort(([a], [b]) => compareAccount(a, b))
    .map(([account, entry]) => ({ account, entry }));
}

/** Next unused `account-N` slot among currently live accounts. */
function nextAccountId(entries) {
  const used = new Set(latestByAccount(entries).filter(({ entry }) => live(entry)).map(({ account }) => account));
  let index = 1;
  while (used.has(`account-${index}`)) index += 1;
  return `account-${index}`;
}

/**
 * Healthy (non-resting) live accounts for `(environment, harness)`, rotated deterministically by `bot` so bots
 * distribute across accounts while keeping sticky affinity until an account rests.
 */
function orderedHealthy(entries, { environment, harness, bot = "", now = Date.now(), excludeAccounts = [], account: only = null }) {
  // A run that is going on renews the very account it started on, whether or not that one rests by now.
  if (only !== null) return latestByAccount(entries).filter(({ account, entry }) => live(entry) && account === only);
  const excluded = new Set(Array.isArray(excludeAccounts) ? excludeAccounts : []);
  const healthy = latestByAccount(entries).filter(({ account, entry }) => live(entry) && !restingAt(entry, now) && !excluded.has(account));
  if (healthy.length <= 1 || typeof bot !== "string" || bot === "") return healthy;
  const start = hash32(`${environment}\n${harness}\n${bot}`) % healthy.length;
  return [...healthy.slice(start), ...healthy.slice(0, start)];
}

/**
 * Status summary per harness for this person's `environment`: never a token, a part of one, or a provider account id.
 * Keeps top-level `{harness, connected, updatedAt}` fields for backward compatibility and adds `connectedCount`,
 * `healthyCount`, `resting` (true when all connected accounts are resting), and `accounts`.
 */
export async function environmentSignInFacts(store, environment, { now = Date.now() } = {}) {
  const facts = [];
  for (const harness of ENVIRONMENT_HARNESSES) {
    const entries = await entriesOf(store, environment, harness);
    const accounts = latestByAccount(entries)
      .filter(({ entry }) => live(entry))
      .map(({ account, entry }) => {
        const resting = restingAt(entry, now);
        const info = entry.meta.runnerEnvironment ?? {};
        return {
          account,
          connected: true,
          connectedAt: connectedAtOf(entry),
          updatedAt: Number.isFinite(entry.meta.updatedAt) ? entry.meta.updatedAt : null,
          resting,
          restingUntil: resting ? info.restingUntil : null,
          ...(harness === "antigravity"
            ? {
                ...(Array.isArray(info.models) ? { models: info.models } : {}),
                ...(Array.isArray(info.quota) ? { quota: info.quota } : {}),
              }
            : {}),
        };
      });
    const connectedCount = accounts.length;
    const healthyCount = accounts.filter((each) => !each.resting).length;
    const connected = connectedCount > 0;
    const updatedAt = connected ? Math.max(...accounts.map((each) => each.updatedAt ?? 0)) || null : null;
    facts.push({
      harness,
      connected,
      updatedAt,
      connectedCount,
      healthyCount,
      resting: connected && healthyCount === 0,
      accounts,
    });
  }
  return facts;
}

/**
 * Seals `secret` as `environment`'s `harness` sign-in.
 * - With an explicit `account`: replaces/re-auths that slot conditionally on the version read, so a replace racing a
 *   disconnect or refresh never writes over the other (and clears any resting window on that slot).
 * - Without `account`: appends a new slot (`account-1`, `account-2`, ...) rather than overwriting an existing one.
 */
async function sealSignIn(store, environment, harness, { account, secret, extra = {} }) {
  const user = userOf(store);
  if (user === null || !validName(environment) || !harnessOk(harness)) return { saved: false, account: null };
  if (account !== undefined && account !== null && !validAccount(account)) return { saved: false, account: null };
  const entries = await entriesOf(store, environment, harness);
  const now = Date.now();
  const version = crypto.randomUUID();
  const explicit = account !== undefined && account !== null;
  const slot = explicit ? account : nextAccountId(entries);
  const earlier = explicit ? entries.find((entry) => accountOfEntry(entry) === slot) ?? null : null;
  const meta = {
    type: "secret",
    name: `${environment} environment ${harness === "codex" ? "ChatGPT" : harness === "antigravity" ? "Antigravity" : "Claude"} sign-in (${slot})`,
    sites: [],
    fields: [],
    people: [user],
    createdBy: user,
    createdAt: earlier?.meta?.createdAt ?? now,
    updatedAt: now,
    madeBy: "bot-runner",
    runnerEnvironment: { environment, harness, account: slot, version, connectedAt: now, ...extra },
    // The shape `openCodexEntry` refreshes in place; no `bot`, so a bot's own Codex lookup never finds it.
    ...(harness === "codex" ? { codex: { environment, account: slot, version } } : {}),
  };
  if (earlier === null) {
    await writeEntry(...scope(store), { id: newEntryId(), meta, secret });
    return { saved: true, account: slot };
  }
  const seen = earlier.meta.runnerEnvironment.version;
  const changed = await changeEntry(...scope(store), earlier.id, (current) =>
    current?.createdBy === user && current.runnerEnvironment?.version === seen ? { meta, secret } : null,
  );
  return { saved: Boolean(changed.written), account: slot };
}

/** Saves a Claude sign-in token (from `claude setup-token`, through the runner's login box) for `environment`. */
export async function saveEnvironmentClaude(store, environment, token, { account } = {}) {
  if (!credentialShaped(token)) return { error: "That sign-in didn't finish. Start it again." };
  if (account !== undefined && account !== null && !validAccount(account)) return { error: "Invalid account name." };
  const result = await sealSignIn(store, environment, "claude-code", {
    account,
    secret: { fields: [], runnerEnvironment: { token: token.trim() } },
    extra: { billing: CLAUDE_SIGN_IN },
  });
  return result.saved ? { ok: true, account: result.account } : { error: "The environment's sign-in changed meanwhile. Check it and try again." };
}

/** Saves a ChatGPT device sign-in (the login box's answer) for `environment`: `{ok, account}`. */
export async function saveEnvironmentCodex(store, environment, auth, { account } = {}) {
  const { access_token, refresh_token, account_id } = auth ?? {};
  if (!TOKEN(access_token) || !TOKEN(refresh_token) || !/^[a-zA-Z0-9_-]{1,128}$/.test(account_id ?? "")) return { ok: false, account: null };
  if (account !== undefined && account !== null && !validAccount(account)) return { ok: false, account: null };
  const result = await sealSignIn(store, environment, "codex", {
    account,
    secret: { fields: [], codex: { access_token, refresh_token, account_id } },
  });
  return { ok: result.saved, account: result.saved ? result.account : null };
}

/** Boolean wrapper over `saveEnvironmentCodex` kept for existing callers. */
export async function connectEnvironmentCodex(store, environment, auth, options) {
  return (await saveEnvironmentCodex(store, environment, auth, options)).ok;
}

/** Saves an Antigravity (Google) sealed profile for `environment`: `{ok, account}` or `{error}`. */
export async function saveEnvironmentAntigravity(store, environment, key, result, { account, loginId } = {}) {
  if (typeof key !== "string" || key.length < 16 || typeof result?.data !== "string" || result.data.length === 0) {
    return { error: "That sign-in didn't finish. Start it again." };
  }
  if (!Array.isArray(result.models) || result.models.length === 0) {
    return { error: "Google returned no eligible models for this account." };
  }
  if (account !== undefined && account !== null && !validAccount(account)) return { error: "Invalid account name." };
  const version = crypto.randomUUID();
  const entries = await entriesOf(store, environment, "antigravity");
  const user = userOf(store);
  if (user === null || !validName(environment)) return { error: "Sign in again, then try again." };
  const explicit = account !== undefined && account !== null;
  const slot = explicit ? account : nextAccountId(entries);
  const earlier = explicit ? entries.find((entry) => accountOfEntry(entry) === slot) ?? null : null;
  const now = Date.now();
  const meta = {
    type: "secret",
    name: `${environment} environment Antigravity sign-in (${slot})`,
    sites: [],
    fields: [],
    people: [user],
    createdBy: user,
    createdAt: earlier?.meta?.createdAt ?? now,
    updatedAt: now,
    madeBy: "bot-runner",
    runnerEnvironment: {
      environment,
      harness: "antigravity",
      account: slot,
      version,
      connectedAt: now,
      billing: ANTIGRAVITY_SIGN_IN,
      ...(typeof loginId === "string" && /^[a-f0-9]{32}$/.test(loginId) ? { loginId } : {}),
      models: result.models,
      ...(Array.isArray(result.quota) ? { quota: result.quota } : {}),
    },
  };
  const secret = { fields: [], antigravity: { key, data: result.data, version } };
  if (earlier === null) {
    await writeEntry(...scope(store), { id: newEntryId(), meta, secret });
    return { ok: true, account: slot, models: result.models, quota: result.quota ?? [] };
  }
  const seen = earlier.meta.runnerEnvironment.version;
  const changed = await changeEntry(...scope(store), earlier.id, (current) =>
    current?.createdBy === user && current.runnerEnvironment?.version === seen ? { meta, secret } : null,
  );
  return changed.written
    ? { ok: true, account: slot, models: result.models, quota: result.quota ?? [] }
    : { error: "The environment's sign-in changed meanwhile. Check it and try again." };
}

/** Finds a live environment Antigravity entry saved for `loginId` (idempotent poll without `code`). */
export async function findEnvironmentAntigravityByLoginId(store, environment, loginId) {
  if (typeof loginId !== "string" || !/^[a-f0-9]{32}$/.test(loginId)) return null;
  const entries = await entriesOf(store, environment, "antigravity");
  const hit = entries.find((entry) => live(entry) && entry.meta.runnerEnvironment?.loginId === loginId);
  if (!hit) return null;
  const info = hit.meta.runnerEnvironment;
  return {
    account: accountOfEntry(hit),
    models: Array.isArray(info.models) ? info.models : [],
    quota: Array.isArray(info.quota) ? info.quota : [],
  };
}

function quotaExhaustedSnapshot(quota) {
  if (!Array.isArray(quota) || quota.length === 0) return false;
  const bucketed = quota.filter((g) => Array.isArray(g?.buckets) && g.buckets.length > 0);
  if (bucketed.length === 0) return false;
  return bucketed.every((g) => g.buckets.every((b) => Number(b?.remaining) <= 0));
}

/**
 * Erases `environment`'s `harness` sign-in(s), keeping a tombstone with a new version so a refresh or resting update
 * already under way can never write the revoked token back or restore it.
 * - With `account`: disconnects only that slot (legacy v1 entries match `account-1`).
 * - Without `account`: disconnects every live slot for `(environment, harness)`.
 */
export async function disconnectEnvironmentSignIn(store, environment, harness, { account } = {}) {
  const user = userOf(store);
  const explicit = account !== undefined && account !== null;
  if (explicit && !validAccount(account)) return { error: "Invalid account name." };
  const liveEntries = (await entriesOf(store, environment, harness))
    .filter(live)
    .filter((entry) => !explicit || accountOfEntry(entry) === account);
  if (liveEntries.length === 0) {
    return { ok: true, removed: false, ...(explicit ? { account } : {}), removedAccounts: [] };
  }
  let changedMeanwhile = false;
  const removed = new Set();
  for (const entry of liveEntries) {
    const seen = entry.meta.runnerEnvironment.version;
    const slot = accountOfEntry(entry);
    const version = crypto.randomUUID();
    const changed = await changeEntry(...scope(store), entry.id, (meta) => {
      if (meta?.createdBy !== user || meta.runnerEnvironment?.version !== seen) return null;
      const { environment: name, harness: kind } = meta.runnerEnvironment;
      return {
        meta: {
          ...meta,
          updatedAt: Date.now(),
          runnerEnvironment: { environment: name, harness: kind, account: slot, version, off: true },
          ...(kind === "codex" ? { codex: { environment: name, account: slot, version, off: true } } : {}),
        },
        secret: { fields: [] },
      };
    });
    if (changed.written) removed.add(slot);
    else changedMeanwhile = true;
  }
  if (changedMeanwhile) return { error: "The environment's sign-in changed meanwhile. Check it and try again." };
  const removedAccounts = [...removed].sort(compareAccount);
  return { ok: true, removed: true, ...(explicit ? { account } : {}), removedAccounts };
}

/**
 * Records a resting window on `(environment, harness, account)` after a rate limit. Preserves `version`,
 * `codex.version`, `connectedAt` and the secret so it never clobbers a concurrent Codex token refresh; refuses
 * tombstoned or replaced entries so it can never resurrect a disconnected account.
 */
export async function restEnvironmentAccount(store, environment, harness, account, { durationMs = ENVIRONMENT_ACCOUNT_REST_MS, now = Date.now() } = {}) {
  const user = userOf(store);
  if (user === null || !validName(environment) || !harnessOk(harness) || !validAccount(account)) return { ok: false, reason: "invalid" };
  if (!Number.isFinite(durationMs) || durationMs <= 0) return { ok: false, reason: "invalid" };
  const entry = (await entriesOf(store, environment, harness)).find((each) => accountOfEntry(each) === account) ?? null;
  if (!live(entry)) return { ok: false, reason: "missing" };
  const seen = entry.meta.runnerEnvironment.version;
  const targetUntil = Math.max(Number(entry.meta.runnerEnvironment.restingUntil) || 0, now + durationMs);
  const changed = await changeEntry(...scope(store), entry.id, (meta, secret) => {
    if (meta?.createdBy !== user || meta.runnerEnvironment?.off === true || meta.runnerEnvironment?.version !== seen) return null;
    return {
      meta: {
        ...meta,
        updatedAt: Math.max(Number(meta.updatedAt) || 0, now),
        runnerEnvironment: { ...meta.runnerEnvironment, account, restingUntil: targetUntil },
      },
      secret,
    };
  });
  return { ok: Boolean(changed.written), account, restingUntil: changed.written ? targetUntil : null };
}

/**
 * Opens a healthy Claude sign-in from `environment`'s pool for one run: `{billing, token, account, hasOtherHealthy}`,
 * or null when no healthy account opens.
 */
export async function openEnvironmentClaude(store, environment, { bot = "", now = Date.now(), excludeAccounts = [], account: only = null } = {}) {
  const entries = await entriesOf(store, environment, "claude-code");
  const candidates = orderedHealthy(entries, { environment, harness: "claude-code", bot, now, excludeAccounts, account: only });
  for (let i = 0; i < candidates.length; i += 1) {
    const { account, entry } = candidates[i];
    const secret = await readSecret(...scope(store), entry.id);
    const token = secret?.runnerEnvironment?.token;
    if (!credentialShaped(token)) continue;
    return {
      billing: entry.meta.runnerEnvironment.billing ?? CLAUDE_SIGN_IN,
      token,
      account,
      hasOtherHealthy: i < candidates.length - 1,
    };
  }
  return null;
}

/** How many healthy accounts `environment` has for `harness` (and, for Antigravity, `model`) beyond `excludeAccounts`. */
export async function healthyEnvironmentAccounts(store, environment, harness, { model, now = Date.now(), excludeAccounts = [] } = {}) {
  const healthy = orderedHealthy(await entriesOf(store, environment, harness), { environment, harness, now, excludeAccounts });
  return (harness === "antigravity" ? healthy.filter(({ entry }) => servesModel(entry, model)) : healthy).length;
}

const isRateLimitMessage = (message) => typeof message === "string" && /\b429\b|rate.?limit|too many requests/i.test(message);

/**
 * Opens a healthy ChatGPT sign-in from `environment`'s pool for one run, refreshing it when it is due. Fails over to
 * the next healthy account in the pool when one cannot open. A 429 here is a busy minute and says nothing about the
 * plan, so the account rests that minute and no longer: it may be the only one every bot has.
 */
export async function openEnvironmentCodex(store, environment, fetcher, report, { bot = "", now = Date.now(), excludeAccounts = [], account: only = null } = {}) {
  const entries = await entriesOf(store, environment, "codex");
  const candidates = orderedHealthy(entries, { environment, harness: "codex", bot, now, excludeAccounts, account: only })
    .filter(({ entry }) => entry.meta.codex?.environment === environment);
  for (let i = 0; i < candidates.length; i += 1) {
    const { account, entry } = candidates[i];
    let rateLimited = false;
    const onReport = (message) => {
      if (isRateLimitMessage(message)) rateLimited = true;
      if (typeof report === "function") report(message);
    };
    const opened = await openCodexEntry(store, entry, fetcher, onReport);
    if (opened && opened.billing === CHATGPT_SIGN_IN) {
      return { ...opened, account, hasOtherHealthy: i < candidates.length - 1 };
    }
    if (rateLimited) {
      await restEnvironmentAccount(store, environment, "codex", account, { durationMs: ENVIRONMENT_ACCOUNT_BUSY_MS, now }).catch(() => null);
    }
  }
  return null;
}

/** Whether an Antigravity account lists `model` and its saved quota has some left. */
function servesModel(entry, model) {
  const info = entry.meta.runnerEnvironment;
  if (model && !(Array.isArray(info?.models) && info.models.some((row) => row?.id === model))) return false;
  return !quotaExhaustedSnapshot(info?.quota);
}

/**
 * Opens a healthy Antigravity (Google) profile from `environment`'s pool for one run:
 * `{billing, profile: {key, data}, account, hasOtherHealthy}`, or null when no healthy account matches.
 * Skips accounts whose saved quota snapshot shows all buckets exhausted (`remaining <= 0`).
 */
export async function openEnvironmentAntigravity(store, environment, model, { bot = "", now = Date.now(), excludeAccounts = [], account: only = null } = {}) {
  const entries = await entriesOf(store, environment, "antigravity");
  const candidates = orderedHealthy(entries, { environment, harness: "antigravity", bot, now, excludeAccounts, account: only })
    .filter(({ entry }) => servesModel(entry, model));
  for (let i = 0; i < candidates.length; i += 1) {
    const { account, entry } = candidates[i];
    const auth = (await readSecret(...scope(store), entry.id))?.antigravity;
    if (!auth?.key || !auth.data || auth.version !== entry.meta.runnerEnvironment?.version) continue;
    return {
      billing: entry.meta.runnerEnvironment.billing ?? ANTIGRAVITY_SIGN_IN,
      profile: { key: auth.key, data: auth.data },
      account,
      hasOtherHealthy: i < candidates.length - 1,
    };
  }
  return null;
}

/**
 * One environment login slot's live state, for a test probe: `{account, connectedAt, version, resting,
 * restingUntil, models}` or null when it is absent, disconnected or tombstoned. Never returns a secret or token.
 */
export async function environmentLoginState(store, environment, harness, account) {
  const user = userOf(store);
  if (user === null || !validName(environment) || !harnessOk(harness) || !validAccount(account)) return null;
  const entries = await entriesOf(store, environment, harness);
  const entry = entries.find((each) => accountOfEntry(each) === account) ?? null;
  if (!live(entry)) return null;
  const info = entry.meta.runnerEnvironment ?? {};
  return {
    account,
    // Only an explicit connect time names the login; a legacy entry's updatedAt moves when the account rests.
    connectedAt: Number.isFinite(info.connectedAt) ? info.connectedAt : null,
    version: typeof info.version === "string" ? info.version : null,
    resting: restingAt(entry),
    restingUntil: restingAt(entry) && Number.isFinite(info.restingUntil) ? info.restingUntil : null,
    ...(harness === "antigravity" && Array.isArray(info.models) ? { models: info.models } : {}),
  };
}

/**
 * Whether the bot has a sign-in of its own for `harness`, whether or not it opens: a bot's own Claude credential
 * entry, its ChatGPT connection while it is not disconnected, or any live Antigravity account of its own. Throws when
 * the vault can't be read, and the gate reads a throw as "it has one", so a vault it could not list never lets an
 * environment's take a bot's own place.
 */
export async function ownSignInPresent(store, bot, harness) {
  const user = userOf(store);
  if (user === null || !BOT.test(bot ?? "")) throw new Error("no person");
  if (harness === "codex") {
    const entry = await connection(store, bot);
    return entry !== null && entry.meta.codex?.off !== true;
  }
  if (harness === "antigravity") {
    return (await agyAccounts(store, bot)).length > 0;
  }
  if (harness !== "claude-code") return true;
  const entries = await listMeta(...scope(store));
  return entries.some(({ meta }) => meta?.runner?.bot === bot && meta.createdBy === user);
}

/**
 * The runner login box an environment sign-in uses: a name per person, environment, harness (and optional explicit
 * `account`) that is a valid bot name for the runner's asks and never one of the person's bots' boxes (`env-` and
 * 32 hex characters). Omitting `account` keeps the legacy hash so sequential sign-ins without `account` match.
 */
export async function loginBoxOf(store, environment, harness, account) {
  const user = userOf(store);
  if (user === null || !validName(environment) || !harnessOk(harness)) return null;
  const explicit = account !== undefined && account !== null;
  if (explicit && !validAccount(account)) return null;
  const key = explicit
    ? `environment-sign-in\n${user}\n${environment}\n${harness}\n${account}`
    : `environment-sign-in\n${user}\n${environment}\n${harness}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return `env-${Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

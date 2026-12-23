/**
 * An environment's model sign-ins (SUPA-300, `projects/environment-model-signins/brief.md`): one Claude sign-in and one
 * ChatGPT (Codex) sign-in per environment, which every bot of the same person whose card picks that environment may
 * run on when it has no sign-in of its own for that harness.
 *
 * Each is sealed in the person's workspace vault like a bot's own (`credential.js`, `codexVault.js`) and like an
 * environment's network secrets (`networkSecrets.js`): its sealed meta names the environment and the harness
 * (`runnerEnvironment`) and the person who saved it (`createdBy`), and only an entry the asking person saved, in this
 * workspace's vault, for this environment and harness, is ever listed, opened, replaced or disconnected. A bot's own
 * entries never match here (they carry `runner.bot` or `codex.bot`), and these never match a bot's own lookups.
 *
 * The bot's own sign-in always goes first (`gate.js`): an environment's is used for a harness only when the bot has
 * none of its own for it. One that is there but does not open, has expired or pays the wrong way is not replaced by
 * the environment's; the run moves on to the next ranked harness instead.
 *
 * Antigravity is left out: its sign-in is a profile restored onto the container's disk (`infra/bot-runner/src/
 * agy-box.js`), so the bot could read it, where a Claude or ChatGPT token is added outside the container by
 * Cloudflare's outbound intercepts and the container holds a placeholder.
 *
 * On by default; `CONTEXT_BOT_ENVIRONMENT_SIGN_INS=off` turns it off: runs use only each bot's own sign-ins, as
 * before, and the operations refuse. Nothing here migrates or writes a bot's own sign-in.
 */

import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { changeEntry, listMeta, newEntryId, readSecret, writeEntry } from "../vault/entries.js";
import { connection, openCodexEntry } from "./codexVault.js";
import { credentialShaped } from "./credential.js";

const { validName } = botEnvironment;
const { CLAUDE_SIGN_IN, CHATGPT_SIGN_IN } = botRunner;

/** The harnesses an environment holds a sign-in for. */
export const ENVIRONMENT_HARNESSES = Object.freeze(["claude-code", "codex"]);
const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const TOKEN = (value) => typeof value === "string" && /^[!-~]{16,16384}$/.test(value);

/** Whether this deployment lets a bot use its environment's sign-ins. The kill switch is `off`. */
export function environmentSignInsOn(env) {
  return env?.CONTEXT_BOT_ENVIRONMENT_SIGN_INS !== "off";
}

const userOf = (store) => (typeof store?.actor?.userId === "string" && store.actor.userId !== "" ? store.actor.userId : null);
const scope = (store) => [store, store.encryptionKey, store.actor.workspaceId];
const harnessOk = (harness) => ENVIRONMENT_HARNESSES.includes(harness);

/** This person's entries for `environment` and `harness`, newest first, tombstones included. */
async function entriesOf(store, environment, harness) {
  const user = userOf(store);
  if (user === null || !validName(environment) || !harnessOk(harness)) return [];
  const entries = await listMeta(...scope(store));
  return entries
    .filter(({ meta }) => meta?.createdBy === user && meta.madeBy === "bot-runner" && meta.runnerEnvironment?.environment === environment && meta.runnerEnvironment.harness === harness)
    .sort((a, b) => Number(b.meta.updatedAt ?? 0) - Number(a.meta.updatedAt ?? 0));
}

const live = (entry) => entry !== null && entry !== undefined && entry.meta.runnerEnvironment.off !== true;

/** `[{harness, connected, updatedAt}]` for this person's `environment`: never a token, a part of one or an account. */
export async function environmentSignInFacts(store, environment) {
  const facts = [];
  for (const harness of ENVIRONMENT_HARNESSES) {
    const entry = (await entriesOf(store, environment, harness))[0] ?? null;
    const connected = live(entry);
    facts.push({
      harness,
      connected,
      updatedAt: connected && Number.isFinite(entry.meta.updatedAt) ? entry.meta.updatedAt : null,
    });
  }
  return facts;
}

/**
 * Seals `secret` as `environment`'s `harness` sign-in, replacing this person's earlier one on condition of the version
 * read, so a replace racing a disconnect or a refresh never writes over the other: `true` when saved.
 */
async function sealSignIn(store, environment, harness, { secret, extra = {} }) {
  const user = userOf(store);
  if (user === null || !validName(environment) || !harnessOk(harness)) return false;
  const earlier = (await entriesOf(store, environment, harness))[0] ?? null;
  const now = Date.now();
  const version = crypto.randomUUID();
  const meta = {
    type: "secret",
    name: `${environment} environment ${harness === "codex" ? "ChatGPT" : "Claude"} sign-in`,
    sites: [],
    fields: [],
    people: [user],
    createdBy: user,
    createdAt: earlier?.meta?.createdAt ?? now,
    updatedAt: now,
    madeBy: "bot-runner",
    runnerEnvironment: { environment, harness, version, ...extra },
    // The shape `openCodexEntry` refreshes in place; no `bot`, so a bot's own Codex lookup never finds it.
    ...(harness === "codex" ? { codex: { environment, version } } : {}),
  };
  if (earlier === null) {
    await writeEntry(...scope(store), { id: newEntryId(), meta, secret });
    return true;
  }
  const seen = earlier.meta.runnerEnvironment.version;
  const changed = await changeEntry(...scope(store), earlier.id, (current) =>
    current?.createdBy === user && current.runnerEnvironment?.version === seen ? { meta, secret } : null,
  );
  return Boolean(changed.written);
}

/** Saves a Claude sign-in token (from `claude setup-token`, through the runner's login box) for `environment`. */
export async function saveEnvironmentClaude(store, environment, token) {
  if (!credentialShaped(token)) return { error: "That sign-in didn't finish. Start it again." };
  const saved = await sealSignIn(store, environment, "claude-code", { secret: { fields: [], runnerEnvironment: { token: token.trim() } }, extra: { billing: CLAUDE_SIGN_IN } });
  return saved ? { ok: true } : { error: "The environment's sign-in changed meanwhile. Check it and try again." };
}

/** Saves a ChatGPT device sign-in (the login box's answer) for `environment`: `true` when saved. */
export async function connectEnvironmentCodex(store, environment, auth) {
  const { access_token, refresh_token, account_id } = auth ?? {};
  if (!TOKEN(access_token) || !TOKEN(refresh_token) || !/^[a-zA-Z0-9_-]{1,128}$/.test(account_id ?? "")) return false;
  return sealSignIn(store, environment, "codex", { secret: { fields: [], codex: { access_token, refresh_token, account_id } } });
}

/**
 * Erases `environment`'s `harness` sign-in, keeping a tombstone with a new version so a refresh already under way can
 * never write the revoked token back: `{ok, removed}`, or `{error}` when it changed meanwhile. Every live entry goes,
 * so a duplicate left by two first sign-ins at once can't outlive it.
 */
export async function disconnectEnvironmentSignIn(store, environment, harness) {
  const user = userOf(store);
  const entries = (await entriesOf(store, environment, harness)).filter(live);
  if (entries.length === 0) return { ok: true, removed: false };
  let changedMeanwhile = false;
  for (const entry of entries) {
    const seen = entry.meta.runnerEnvironment.version;
    const version = crypto.randomUUID();
    const changed = await changeEntry(...scope(store), entry.id, (meta) => {
      if (meta?.createdBy !== user || meta.runnerEnvironment?.version !== seen) return null;
      const { environment: name, harness: kind } = meta.runnerEnvironment;
      return {
        meta: { ...meta, updatedAt: Date.now(), runnerEnvironment: { environment: name, harness: kind, version, off: true }, ...(kind === "codex" ? { codex: { environment: name, version, off: true } } : {}) },
        secret: { fields: [] },
      };
    });
    if (!changed.written) changedMeanwhile = true;
  }
  return changedMeanwhile ? { error: "The environment's sign-in changed meanwhile. Check it and try again." } : { ok: true, removed: true };
}

/** Opens `environment`'s Claude sign-in for one run: `{billing, token}`, or null. */
export async function openEnvironmentClaude(store, environment) {
  const entry = (await entriesOf(store, environment, "claude-code"))[0] ?? null;
  if (!live(entry)) return null;
  const secret = await readSecret(...scope(store), entry.id);
  const token = secret?.runnerEnvironment?.token;
  if (!credentialShaped(token)) return null;
  return { billing: entry.meta.runnerEnvironment.billing ?? CLAUDE_SIGN_IN, token };
}

/** Opens `environment`'s ChatGPT sign-in for one run, refreshing it when it is due: as `openCodex` answers, or null. */
export async function openEnvironmentCodex(store, environment, fetcher, report) {
  const entry = (await entriesOf(store, environment, "codex"))[0] ?? null;
  if (!live(entry) || entry.meta.codex?.environment !== environment) return null;
  const opened = await openCodexEntry(store, entry, fetcher, report);
  return opened && opened.billing === CHATGPT_SIGN_IN ? opened : null;
}

/**
 * Whether the bot has a sign-in of its own for `harness`, whether or not it opens: a bot's own Claude credential
 * entry, or its ChatGPT connection while it is not disconnected. Throws when the vault can't be read, and the gate
 * reads a throw as "it has one", so a vault it could not list never lets an environment's take a bot's own place.
 */
export async function ownSignInPresent(store, bot, harness) {
  const user = userOf(store);
  if (user === null || !BOT.test(bot ?? "")) throw new Error("no person");
  if (harness === "codex") {
    const entry = await connection(store, bot);
    return entry !== null && entry.meta.codex?.off !== true;
  }
  if (harness !== "claude-code") return true;
  const entries = await listMeta(...scope(store));
  return entries.some(({ meta }) => meta?.runner?.bot === bot && meta.createdBy === user);
}

/**
 * The runner login box an environment sign-in uses: a name per person, environment and harness that is a valid bot
 * name for the runner's asks and never one of the person's bots' boxes (`env-` and 32 hex characters).
 */
export async function loginBoxOf(store, environment, harness) {
  const user = userOf(store);
  if (user === null || !validName(environment) || !harnessOk(harness)) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`environment-sign-in\n${user}\n${environment}\n${harness}`));
  return `env-${Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

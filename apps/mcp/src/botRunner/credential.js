/**
 * A bot runner bot's model credential: its Claude sign-in token, or its Anthropic or DeepSeek API key
 * (`projects/bot-runner`, SUPA-208; the 7:30 AM ET Dec 11 design). It is sealed in the bot's workspace vault with the
 * workspace's vault key, like every other key, and opened here, in the gateway, only when a run starts
 * (`botRunner/gate.js`), to be handed to that one container run. It is never on the card, in the runner's Durable
 * Object, in a log or in an answer: the app learns only that one is saved, which billing it pays and its last four
 * characters.
 *
 * One entry per bot and person: its sealed meta names the bot (`runner.bot`) and the person who saved it
 * (`createdBy`), and only an entry the bot's own person saved is ever opened for it, so a key somebody else saved
 * under another person's bot's name is never used.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { changeEntry, listMeta, newEntryId, readSecret, writeEntry } from "../vault/entries.js";

const { BILLINGS, CLAUDE_SIGN_IN } = botRunner;

/** What a pasted credential may look like: one line of visible characters, no spaces. */
const SECRET = /^[\x21-\x7e]{20,1024}$/;
const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;

const userOf = (store) => (typeof store?.actor?.userId === "string" && store.actor.userId !== "" ? store.actor.userId : null);
const keysOf = (store) => store?.encryptionKey;
const workspaceOf = (store) => store?.actor?.workspaceId;

/** Whether `secret` is shaped like a credential we would store. */
export function credentialShaped(secret) {
  return typeof secret === "string" && SECRET.test(secret.trim());
}

/** The bot's entry this person saved: `{id, meta}`, or null. */
async function entryOf(store, bot) {
  const user = userOf(store);
  if (user === null || !BOT.test(bot ?? "")) return null;
  const entries = await listMeta(store, keysOf(store), workspaceOf(store));
  const mine = entries.filter((entry) => entry.meta?.runner?.bot === bot && entry.meta?.createdBy === user);
  mine.sort((a, b) => Number(b.meta.updatedAt ?? 0) - Number(a.meta.updatedAt ?? 0));
  return mine[0] ?? null;
}

/** What the app may know: `{saved, billing, ends}`. */
export async function credentialFacts(store, bot) {
  const entry = await entryOf(store, bot).catch(() => null);
  if (entry === null) return { saved: false, billing: null, ends: null };
  const { billing, ends, alternate, backupActive } = entry.meta.runner;
  return {
    saved: true, billing: billing ?? null, ends: typeof ends === "string" ? ends : null,
    ...(billing === CLAUDE_SIGN_IN ? {
      claude: { revision: revisionOf(entry.meta), hasBackup: alternate === true, usingBackup: backupActive === true },
    } : {}),
  };
}

/**
 * Seals `secret` as the bot's credential, replacing the one this person saved before. `{ok, ends}` or `{error}`.
 * `name` is the bot's display name, for the entry's own name in the vault.
 */
export async function saveCredential(store, { bot, name, billing, secret }) {
  const user = userOf(store);
  if (user === null) return { error: "Sign in again, then save the key." };
  if (!BOT.test(bot ?? "")) return { error: "That bot's name isn't valid." };
  if (!BILLINGS.includes(billing)) return { error: "Pick how the bot pays: their Claude plan, an Anthropic key or a DeepSeek key." };
  if (!credentialShaped(secret)) return { error: "That doesn't look like a key. Paste it again, on one line." };
  const value = secret.trim();
  const ends = value.slice(-4);
  const earlier = await entryOf(store, bot);
  if (earlier?.meta.runner.alternate && billing !== CLAUDE_SIGN_IN)
    return { error: "Switch to the primary Claude account and remove the backup before changing to an API key." };
  const id = earlier?.id ?? newEntryId();
  const now = Date.now();
  const label = typeof name === "string" && name.trim() !== "" ? name.trim().slice(0, 60) : bot;
  const meta = {
    type: "secret",
    name: `${label} model ${billing === CLAUDE_SIGN_IN ? "sign-in" : "key"}`,
    sites: [],
    fields: [],
    people: [user],
    createdBy: user,
    createdAt: earlier?.meta?.createdAt ?? now,
    updatedAt: now,
    madeBy: "bot-runner",
    runner: { bot, billing, ends },
  };
  if (earlier) {
    const result = await changeEntry(store, keysOf(store), workspaceOf(store), id, (old, data) => {
      if (old.createdBy !== user || old.runner?.bot !== bot || revisionOf(old) !== revisionOf(earlier.meta)) return null;
      if (old.runner.alternate) {
        if (!credentialShaped(data.runner.other) || data.runner.other === value) return null;
        meta.runner.alternate = true;
        meta.runner.backupActive = old.runner.backupActive;
      }
      meta.runner.revision = crypto.randomUUID();
      return { meta, secret: { ...data, runner: { ...data.runner, token: value } } };
    });
    if (!result.written) return { error: "Check the selected account in Setup and sign in again." };
  } else {
    await writeEntry(store, keysOf(store), workspaceOf(store), { id, meta, secret: { fields: [], runner: { token: value } } });
  }
  return { ok: true, ends };
}

// Older entries have only updatedAt. Each subsequent edit rotates the revision.
const revisionOf = (meta) => meta.runner.revision ?? String(meta.updatedAt);

/** Only the selected sign-in occupies token. The next run sees the new choice
 * without changing the bot card, reopening a running session or copying a grant. */
export async function editClaude(store, { bot, op, revision }, token) {
  const entry = await entryOf(store, bot);
  const stale = { error: "Claude sign-ins changed. Reopen Billing and try again." };
  if (!entry) return stale;
  const result = await changeEntry(store, keysOf(store), workspaceOf(store), entry.id, (meta, secret) => {
    const r = meta.runner;
    const keys = secret.runner;
    if (meta.createdBy !== userOf(store) || r?.bot !== bot || r.billing !== CLAUDE_SIGN_IN ||
        revisionOf(meta) !== revision || !credentialShaped(keys?.token)) return null;
    if (op === "claude-add") {
      if (r.alternate || keys.other || !credentialShaped(token) || keys.token === token.trim()) return null;
      keys.other = token.trim();
      r.alternate = true;
    } else {
      if (!r.alternate || !credentialShaped(keys.other)) return null;
      if (op === "claude-remove") {
        if (r.backupActive) return null;
        delete keys.other;
        delete r.alternate;
        delete r.backupActive;
      } else {
        if (!["claude-primary", "claude-backup"].includes(op)) return null;
        const backup = op === "claude-backup";
        if (backup === Boolean(r.backupActive)) return null;
        [keys.token, keys.other] = [keys.other, keys.token];
        r.backupActive = backup;
        r.ends = keys.token.slice(-4);
      }
    }
    meta.updatedAt = Date.now();
    r.revision = crypto.randomUUID();
    return { meta, secret };
  });
  return result.written ? { ok: true } : stale;
}

/** Opens the bot's credential for one run: `{billing, token}`, or null when there is none or it does not open. */
export async function openCredential(store, bot) {
  const entry = await entryOf(store, bot).catch(() => null);
  if (entry === null) return null;
  try {
    const secret = await readSecret(store, keysOf(store), workspaceOf(store), entry.id);
    const token = secret?.runner?.token;
    if (!credentialShaped(token)) return null;
    const { billing, alternate, backupActive } = entry.meta.runner;
    const eligible = billing === CLAUDE_SIGN_IN && alternate && !backupActive && credentialShaped(secret.runner.other);
    return { billing, token, ...(eligible ? { claudeRevision: revisionOf(entry.meta) } : {}) };
  } catch {
    return null;
  }
}

/** Where each billing's harness sends its credential, and how (verified against Claude Code 2.1, `bot-runner.md`). */
const MODEL_HOSTS = Object.freeze({ anthropic: "api.anthropic.com", deepseek: "api.deepseek.com" });
const DEEPSEEK_BASE_URL = `https://${MODEL_HOSTS.deepseek}/anthropic`;
/** What the container holds where a credential would be: enough for the harness to start, worth nothing outside. */
export const INJECTED_PLACEHOLDER = "placeholder-injected";

/**
 * The container's environment for one run, and the secret Cloudflare adds outside it (`infra/bot-runner/src/egress.js`):
 * the harness reads a placeholder under its credential's own name, so it starts and sends the header, and the
 * intercept for the model's host replaces that header with the real one. Claude Code sends a Claude sign-in token as
 * `Authorization: Bearer` (adding its own `anthropic-beta: oauth-…`), an API key as `x-api-key`, and
 * `ANTHROPIC_AUTH_TOKEN` (DeepSeek's Anthropic-compatible endpoint) as `Authorization: Bearer`; it reaches no other
 * host with them.
 */
export function harnessInjection({ billing, token, codexAccount, route }, model) {
  if (codexAccount) return { env: {}, secret: { host: "chatgpt.com", header: "Authorization", value: "Bearer " + token, codexAccount, route } };
  if (billing === CLAUDE_SIGN_IN) {
    return { env: { CLAUDE_CODE_OAUTH_TOKEN: INJECTED_PLACEHOLDER }, secret: { host: MODEL_HOSTS.anthropic, header: "Authorization", value: `Bearer ${token}` } };
  }
  if (billing === "deepseek-key") {
    return {
      env: { ANTHROPIC_BASE_URL: DEEPSEEK_BASE_URL, ANTHROPIC_AUTH_TOKEN: INJECTED_PLACEHOLDER, ANTHROPIC_MODEL: model, ANTHROPIC_SMALL_FAST_MODEL: model },
      secret: { host: MODEL_HOSTS.deepseek, header: "Authorization", value: `Bearer ${token}` },
    };
  }
  return { env: { ANTHROPIC_API_KEY: INJECTED_PLACEHOLDER }, secret: { host: MODEL_HOSTS.anthropic, header: "x-api-key", value: token } };
}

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
import { listMeta, newEntryId, readSecret, writeEntry } from "../vault/entries.js";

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
  return { saved: true, billing: entry.meta.runner.billing ?? null, ends: typeof entry.meta.runner.ends === "string" ? entry.meta.runner.ends : null };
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
  await writeEntry(store, keysOf(store), workspaceOf(store), { id, meta, secret: { fields: [], runner: { token: value } } });
  return { ok: true, ends };
}

/** Opens the bot's credential for one run: `{billing, token}`, or null when there is none or it does not open. */
export async function openCredential(store, bot) {
  const entry = await entryOf(store, bot).catch(() => null);
  if (entry === null) return null;
  try {
    const secret = await readSecret(store, keysOf(store), workspaceOf(store), entry.id);
    const token = secret?.runner?.token;
    if (!credentialShaped(token)) return null;
    return { billing: entry.meta.runner.billing, token };
  } catch {
    return null;
  }
}

/**
 * The container's environment for one run: the credential under the name its harness reads, never anything else of
 * the person's. DeepSeek is reached through its Anthropic-compatible endpoint.
 */
export function harnessEnv({ billing, token }, model) {
  if (billing === CLAUDE_SIGN_IN) return { CLAUDE_CODE_OAUTH_TOKEN: token };
  if (billing === "deepseek-key") {
    return { ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic", ANTHROPIC_AUTH_TOKEN: token, ANTHROPIC_MODEL: model, ANTHROPIC_SMALL_FAST_MODEL: model };
  }
  return { ANTHROPIC_API_KEY: token };
}

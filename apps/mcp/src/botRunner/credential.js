/**
 * A bot runner bot's model credential: its Claude sign-in token, or its Anthropic, DeepSeek or OpenRouter API key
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
import { deleteEntry, listMeta, newEntryId, readSecret, writeEntry } from "../vault/entries.js";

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

/** Every entry this person saved for the bot, newest first. */
async function entriesOf(store, bot) {
  const user = userOf(store);
  if (user === null || !BOT.test(bot ?? "")) return [];
  const entries = await listMeta(store, keysOf(store), workspaceOf(store));
  const mine = entries.filter((entry) => entry.meta?.runner?.bot === bot && entry.meta?.createdBy === user);
  mine.sort((a, b) => Number(b.meta.updatedAt ?? 0) - Number(a.meta.updatedAt ?? 0));
  return mine;
}

/** The bot's entry this person saved: `{id, meta}`, or null. */
async function entryOf(store, bot) {
  return (await entriesOf(store, bot))[0] ?? null;
}

/** Erases every Claude sign-in this person saved for the bot, and how many there were. An API key is left alone. */
export async function removeClaudeSignIn(store, bot) {
  const signIns = (await entriesOf(store, bot)).filter((entry) => entry.meta.runner.billing === CLAUDE_SIGN_IN);
  for (const entry of signIns) await deleteEntry(store, entry.id);
  return signIns.length;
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
  if (!BILLINGS.includes(billing)) return { error: "Pick how the bot pays: their Claude plan, or an Anthropic, DeepSeek or OpenRouter key." };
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

/** Where each billing's harness sends its credential, and how (verified against Claude Code 2.1, `bot-runner.md`). */
const MODEL_HOSTS = Object.freeze({ anthropic: "api.anthropic.com", deepseek: "api.deepseek.com", openrouter: "openrouter.ai" });
const DEEPSEEK_BASE_URL = `https://${MODEL_HOSTS.deepseek}/anthropic`;
/**
 * A DeepSeek card may be paid with an OpenRouter key instead, told by how its keys start. The runner's intercept names
 * the model and the companies that may serve it (`infra/bot-runner/src/openRouter.js`).
 */
const OPENROUTER_BASE_URL = `https://${MODEL_HOSTS.openrouter}/api`;
const OPENROUTER_KEY = /^sk-or-/;
const CLAUDE_CODE_CONTEXT = 200_000;
/** What the container holds where a credential would be: enough for the harness to start, worth nothing outside. */
export const INJECTED_PLACEHOLDER = "placeholder-injected";

/**
 * The container's environment for one run, and the secret Cloudflare adds outside it (`infra/bot-runner/src/egress.js`):
 * the harness reads a placeholder under its credential's own name, so it starts and sends the header, and the
 * intercept for the model's host replaces that header with the real one. Claude Code sends a Claude sign-in token as
 * `Authorization: Bearer` (adding its own `anthropic-beta: oauth-…`), an API key as `x-api-key`, and
 * `ANTHROPIC_AUTH_TOKEN` (DeepSeek's or OpenRouter's Anthropic-compatible endpoint) as `Authorization: Bearer`; it reaches no other
 * host with them.
 *
 * An `openrouter-key` run also needs `offer`, its model's line of the catalogue (`openRouterCatalog.js`): which companies
 * may serve it. Without one it throws, so no run goes out with nothing chosen.
 */
export function harnessInjection({ billing, token, codexAccount, route, offer }, model) {
  if (codexAccount) return { env: {}, secret: { host: "chatgpt.com", header: "Authorization", value: "Bearer " + token, codexAccount, route } };
  if (billing === CLAUDE_SIGN_IN) {
    return { env: { CLAUDE_CODE_OAUTH_TOKEN: INJECTED_PLACEHOLDER }, secret: { host: MODEL_HOSTS.anthropic, header: "Authorization", value: `Bearer ${token}` } };
  }
  if (billing === "openrouter-key") {
    if (!offer) throw new Error("an OpenRouter run needs its offer");
    return {
      env: {
        ANTHROPIC_BASE_URL: OPENROUTER_BASE_URL, ANTHROPIC_AUTH_TOKEN: INJECTED_PLACEHOLDER, ANTHROPIC_MODEL: model, ANTHROPIC_SMALL_FAST_MODEL: model,
        // Claude Code takes a model it doesn't know to have 200,000 tokens; one with fewer is told, so it compacts in time.
        ...(offer.context < CLAUDE_CODE_CONTEXT ? { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(offer.context) } : {}),
      },
      secret: { host: MODEL_HOSTS.openrouter, header: "Authorization", value: `Bearer ${token}`, openRouter: { model: offer.id, hosts: offer.hosts, private: offer.private } },
    };
  }
  if (billing === "deepseek-key") {
    const openRouter = OPENROUTER_KEY.test(token);
    return {
      env: { ANTHROPIC_BASE_URL: openRouter ? OPENROUTER_BASE_URL : DEEPSEEK_BASE_URL, ANTHROPIC_AUTH_TOKEN: INJECTED_PLACEHOLDER, ANTHROPIC_MODEL: model, ANTHROPIC_SMALL_FAST_MODEL: model },
      secret: { host: openRouter ? MODEL_HOSTS.openrouter : MODEL_HOSTS.deepseek, header: "Authorization", value: `Bearer ${token}`, ...(openRouter ? { openRouter: true } : {}) },
    };
  }
  return { env: { ANTHROPIC_API_KEY: INJECTED_PLACEHOLDER }, secret: { host: MODEL_HOSTS.anthropic, header: "x-api-key", value: token } };
}

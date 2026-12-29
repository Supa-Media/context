"use strict";

/**
 * How a bot runs and what it may spend, as its card states it (`projects/bot-runner`, SUPA-208; Seyi's decisions of
 * 6:52 AM ET Dec 11, 2026). Read the same way by the gateway, which starts a run, and by the app's bot panel, which
 * edits these lines in place.
 *
 * - `runs_on:` `cloudflare` (the bot runner Worker: one Durable Object per bot, a container per run), `computer` (a
 *   computer a person lent, through the `context-machine` runner: docs/decisions/app-and-console/computers.md) or
 *   `self-hosted` (the default: the box, a desktop or any machine running the bot itself). Every existing card stays
 *   self-hosted until its person switches it.
 * - `computer:` for `runs_on: computer`, which one: `any` (the default: the first of its owner's own that admits
 *   the bot, never a colleague's) or one machine's id. A computer runs `claude-code` and `codex` on its own sign-in; no key is sent.
 * - `harness:` the agent program a run starts. runs `claude-code` and `codex` on Cloudflare; the others stay self-hosted.
 * - `model:` the model id the harness is started with.
 * - `billing:` `subscription` (a Claude Max or Pro sign-in), `anthropic-key`, `deepseek-key` or `openrouter-key`
 *   (any model OpenRouter lists, named as it names them: `z-ai/glm-5.4`). The credential itself
 *   is never on the card: it is sealed in the workspace's vault and opened by the gateway only when a run starts.
 * - `plan:` for a subscription, `pro`, `max-5x` or `max-20x`, shown only.
 * - `daily_limit:` dollars a day, estimated at list prices. Dollars only; tokens are shown read-only (decision 6).
 * - `helper_limit:` maximum concurrent helpers per run, from 1 to 20 (default 6).
 * - `helper_models:` which small, medium and large classes helpers may use (`packages/shared/src/modelClasses.cjs`).
 *   Omitted, helpers may use any class at or below the card's own `model:`.
 * - `fallback:` what a Cloudflare run starts when its own harness can't: `codex` (the default for `antigravity`),
 *   `claude` (`claude-code`, `claude-haiku`) for a `codex` card, or `none`. `fallback_model:` the model it starts
 *   with: a Codex model, `gpt-6.1-terra` when the card names none, or for a Claude fallback a Claude model,
 *   `claude-haiku-5-5` when the card names none. A fallback needs the bot's sign-in for it (ChatGPT for Codex,
 *   Claude for Claude); without one nothing changes (Dev2, Dec 16, 2026).
 * - `fallbacks:` the ranked list of harnesses tried after the card's own, in order (`[codex, claude]`), each with the
 *   same model rules as `fallback:`, plus `google` (`antigravity`, `gemini-4-neon-medium` unless the card names another
 *   Antigravity model). When the card has it, it replaces `fallback:`; `none` or `[]` is no fallback
 *   (SUPA-300). A card with `fallback:` alone keeps the one backup it had. `fallback_model:` may be a list, one model
 *   for each backup (`[claude-sonnet-5-5, gpt-6.1-terra]`): each takes the first one it can run. A card with the list
 *   runs on its environment's accounts before any sign-in of its own (`sharesAccounts`); a list of only its own harness
 *   (`fallbacks: [claude]` on a Claude bot) means those accounts and no other harness.
 * - `batch_minutes:` how long a Cloudflare bot's mail waits so a burst becomes one run, a whole number of minutes from
 *   1 to 30; 15 when the card has none (Seyi, 7:07 PM ET Dec 11). A person's line or an interrupt skips the wait.
 * - `system:` `tex` (Tex's graph runs this bot) or `runner` (the default, and any other word), and `only_my_computers:`.
 *   Both are only read here; nothing acts on them yet (SUPA-367, docs/decisions/app-and-console/one-kind-of-bot.md).
 *   The engine and computer those lines choose together are `engineLinesOf` (`texContract/engineChoice.cjs`).
 *
 * Pure and dependency-free.
 */

const { CLASS_DEFAULTS, tierOf } = require("./modelClasses.cjs");
const { ANY_COMPUTER, computerOf, engineLinesOf } = require("./texContract/engineChoice.cjs");

const RUNS_ON = Object.freeze(["self-hosted", "cloudflare", "computer"]);
const HARNESSES = Object.freeze(["claude-code", "codex", "antigravity", "opencode", "deepseek-cli", "hermes", "grok"]);
/** What a Cloudflare run can start. */
const CLOUD_HARNESSES = Object.freeze(["claude-code", "codex", "antigravity"]);
/** What a lent computer can start, on its own sign-in. */
const COMPUTER_HARNESSES = Object.freeze(["claude-code", "codex"]);
const BILLINGS = Object.freeze(["subscription", "anthropic-key", "deepseek-key", "openrouter-key"]);
/** The billing paid by the person's own Claude plan, signed in with `claude setup-token` rather than a pasted key. */
const CLAUDE_SIGN_IN = BILLINGS[0];
const CHATGPT_SIGN_IN = BILLINGS[0];
const ANTIGRAVITY_SIGN_IN = BILLINGS[0];
const PLANS = Object.freeze(["pro", "max-5x", "max-20x"]);
const DEFAULT_DAILY_LIMIT = 10;
const MAX_DAILY_LIMIT = 5000;
/** A mail batch window, in whole minutes, and the one a card with none gets. */
const MIN_BATCH_MINUTES = 1;
const MAX_BATCH_MINUTES = 30;
const DEFAULT_BATCH_MINUTES = 15;
/** How long a box stays running after a run, for the next one (`infra/bot-runner/src/warm.js`): 0, off, by default. */
const MAX_WARM_MINUTES = 60;
const MIN_HELPER_LIMIT = 1;
// Six fits one standard-1 container (4 GiB): about 0.5 GiB per Claude Code helper plus about 1 GiB for the run. Ten
// helpers failed about half their helpers and crashed Workhorse runs (Dev2, 2026-12-17: "cap it at 6 helpers"). Ten is
// allowed again now that a bot above 6 helpers gets a bigger box (BOX_SCALING, Seyi, 12:05 PM ET Dec 23, 2026). Twenty
// is allowed since Seyi's 3:24 PM ET Dec 23, 2026 approval ("Ok lets just do it, we need Torvalds working harder") of 20
// helpers for Torvalds on Standard-4 (12 GiB, rated for 22).
const MAX_HELPER_LIMIT = 20;
const DEFAULT_HELPER_LIMIT = 6;

/**
 * SUPA-241: a run's container ("box") by helper count, from the rule of thumb helpers ≈ (GiB − 1) ÷ 0.5 (brief
 * projects/bot-box-scaling/brief.md). `perHour` is US dollars per running hour, Cloudflare Containers pricing of
 * Dec 17, 2026. The runner starts a run on `boxFor(...).instance` and the bot's Run panel shows `boxParts`, so both
 * read this one table and this one flag.
 *
 * SUPA-317 (brief projects/helper-classes-and-budgets/brief.md): every helper is light and a heavy command takes one of
 * the box's `heavySlots` while it runs, under the bound 1 GiB + 0.5 GiB x live light processes (the main run and each
 * helper) + 1.5 GiB x held heavy slots <= memory (`infra/bot-runner/src/heavy-lock.sh`). `besideHeavy` is the helpers
 * that fit beside the main run and one heavy slot: (memory - 1 - 1.5) / 0.5 - 1.
 */
const BOXES = Object.freeze([
  Object.freeze({ instance: "standard-1", label: "Standard-1", vcpu: 0.5, memoryGiB: 4, helpers: 6, besideHeavy: 2, heavySlots: 1, perHour: 0.07 }),
  // Nine, not the rule of thumb's ten: 10 helpers go to standard-3 (8 GiB), which has room for heavy builds and tests
  // beside the helpers (Seyi, 12:05 PM ET Dec 23, 2026: "lets get bigger boxes and raise the cap to 10").
  Object.freeze({ instance: "standard-2", label: "Standard-2", vcpu: 1, memoryGiB: 6, helpers: 9, besideHeavy: 6, heavySlots: 1, perHour: 0.13 }),
  Object.freeze({ instance: "standard-3", label: "Standard-3", vcpu: 2, memoryGiB: 8, helpers: 14, besideHeavy: 10, heavySlots: 2, perHour: 0.22 }),
  Object.freeze({ instance: "standard-4", label: "Standard-4", vcpu: 4, memoryGiB: 12, helpers: 22, besideHeavy: 18, heavySlots: 4, perHour: 0.4 }),
]);
/**
 * The off switch: while false every run gets BOXES[0], today's box. Turned on by Seyi at 12:05 PM ET on Dec 23, 2026
 * ("yeah lets get bigger boxes and raise the cap to 10"), so a bot whose helper_limit is above 6 runs on a bigger box.
 * Set it back to false to put every run on standard-1.
 */
const BOX_SCALING = true;

/**
 * The smallest box that holds a helper limit; BOXES[0] whenever `scaling` is off. With helper classes on (SUPA-317,
 * the `runner.helper-classes` flag, `classes`), the limit must fit beside one heavy slot: up to 2 on standard-1, 3 to 6
 * on standard-2, 7 to 10 on standard-3, and more on standard-4, where a heavy command waits for helpers to drop to 18.
 * Off, the flat count of before.
 */
function boxFor(helperLimit, scaling = BOX_SCALING, classes = true) {
  if (scaling !== true) return BOXES[0];
  const limit = Number.isInteger(helperLimit) && helperLimit > 0 ? helperLimit : 0;
  const fits = (box) => (classes === false ? box.helpers : box.besideHeavy) >= limit;
  return BOXES.find(fits) ?? BOXES[BOXES.length - 1];
}

/** The Run panel's Box line, in its spec's order (projects/bot-box-scaling/ui-spec.md): size, memory, vCPU, cost, helpers. */
function boxParts(box, helperLimit) {
  return [box.label, `${box.memoryGiB} GiB memory`, `${box.vcpu} vCPU`, `$${box.perHour.toFixed(2)} per running hour`, `${helperLimit} ${helperLimit === 1 ? "helper" : "helpers"}`];
}
/** What "Raise for today" adds. */
const RAISE_STEP = 5;

/**
 * The models a managed run can name, with list prices in dollars per million tokens, in and out. Anthropic's from
 * its price list (Dec 2026); DeepSeek's from its peak-hour rates (off-peak is half), through its Anthropic-compatible
 * endpoint. An estimate, which is all a subscription's spend can be.
 */
const MODELS = Object.freeze([
  // Standard list prices for the local estimate only. Availability comes from Codex.
  { id: "gpt-5.4", label: "GPT-5.4", provider: "openai", inPerM: 2.5, outPerM: 15 },
  { id: "gpt-5.4-mini", label: "GPT-5.4 mini", provider: "openai", inPerM: 0.75, outPerM: 4.5 },
  { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", provider: "openai", inPerM: 8, outPerM: 40 },
  { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", provider: "openai", inPerM: 1, outPerM: 5 },
  { id: "gpt-6-luna", label: "GPT-6 Luna", provider: "openai", inPerM: 0.1, outPerM: 0.5 },
  { id: "gpt-5.5", label: "GPT-5.5", provider: "openai", inPerM: 5, outPerM: 30 },
  { id: "claude-opus-5-6", label: "Claude Opus 5.6", provider: "anthropic", inPerM: 4, outPerM: 20 },
  { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", provider: "anthropic", inPerM: 2, outPerM: 10 },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", provider: "anthropic", inPerM: 4, outPerM: 20 },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", provider: "anthropic", inPerM: 2, outPerM: 10 },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", provider: "anthropic", inPerM: 0.1, outPerM: 0.5 },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", provider: "anthropic", inPerM: 8, outPerM: 40 },
  { id: "deepseek-flash", label: "DeepSeek Flash", provider: "deepseek", inPerM: 0.3, outPerM: 1.2 },
  { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro", provider: "deepseek", inPerM: 1.32, outPerM: 3.96 },
]);
const DEFAULT_MODEL = { openai: "gpt-5.4", anthropic: "claude-sonnet-5-5", deepseek: "deepseek-flash", openrouter: "deepseek/deepseek-v4.1-flash-1214" };
/** A model as OpenRouter names it: its maker, a slash, its name. Which ones it has is read live (`openRouterCatalog.js`). */
const OPENROUTER_ID = /^[a-z0-9][a-z0-9-]{0,63}\/[a-z0-9][a-z0-9._-]{0,95}$/;
const isOpenRouterId = (id) => typeof id === "string" && OPENROUTER_ID.test(id);

const HARNESS_LABEL = Object.freeze({ "claude-code": "Claude Code", codex: "Codex", antigravity: "Google Antigravity", opencode: "OpenCode", "deepseek-cli": "DeepSeek CLI", hermes: "Hermes", grok: "Grok" });
const BILLING_LABEL = Object.freeze({ subscription: "Claude Code (Max/Pro)", "anthropic-key": "Anthropic API key", "deepseek-key": "DeepSeek API key", "openrouter-key": "OpenRouter API key" });
const PLAN_LABEL = Object.freeze({ pro: "Claude Pro", "max-5x": "Claude Max 5x", "max-20x": "Claude Max 20x" });

const word = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");
const oneOf = (list, value, fallback) => (list.includes(word(value)) ? word(value) : fallback);

function modelOf(id) {
  return MODELS.find((model) => model.id === word(id)) ?? null;
}

/** Which provider a billing pays. */
function providerOf(billing) {
  if (billing === "openrouter-key") return "openrouter";
  return billing === "deepseek-key" ? "deepseek" : "anthropic";
}

/** A dollar amount from a card line (`10`, `$10`, `12.5`), or null. */
function dollars(value) {
  const raw = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim().replace(/^\$/, "")) : NaN;
  if (!Number.isFinite(raw) || raw <= 0 || raw > MAX_DAILY_LIMIT) return null;
  return Math.round(raw * 100) / 100;
}

/** Front matter and the panel input may supply a decimal string. */
function helperLimitOf(value) {
  const count = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  return Number.isInteger(count) && count >= MIN_HELPER_LIMIT && count <= MAX_HELPER_LIMIT ? count : null;
}

/** A batch window from a card line (`5`, `"15"`): a whole number of minutes from 1 to 30, or null. */
function batchMinutesOf(value) {
  const raw = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value.trim()) : NaN;
  return Number.isInteger(raw) && raw >= MIN_BATCH_MINUTES && raw <= MAX_BATCH_MINUTES ? raw : null;
}

/** Warm minutes from a card line (`60`, `"30"`): a whole number from 0 to 60, or null. */
function warmMinutesOf(value) {
  const raw = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value.trim()) : NaN;
  return Number.isInteger(raw) && raw >= 0 && raw <= MAX_WARM_MINUTES ? raw : null;
}

/**
 * The card's run settings, every field read with its default. `props` is the card's front matter. The model falls
 * back to the billing's default when the card names one its billing can't pay for.
 */
function runSettings(props) {
  const p = props && typeof props === "object" ? props : {};
  const runsOn = oneOf(RUNS_ON, p.runs_on, "self-hosted");
  const harness = oneOf(HARNESSES, p.harness, "claude-code");
  const billing = oneOf(BILLINGS, p.billing, "subscription");
  const provider = harness === "codex" ? "openai" : providerOf(billing);
  // A name OpenRouter doesn't have is kept, so the run is refused by name and never starts on another model.
  const named = provider === "openrouter" ? (word(p.model) === "" ? null : { id: word(p.model), provider }) : modelOf(p.model);
  const model = harness === "antigravity" ? (typeof p.model === "string" ? p.model : "") : named !== null && named.provider === provider ? named.id : DEFAULT_MODEL[provider];
  const plan = harness === "claude-code" && billing === "subscription" ? oneOf(PLANS, p.plan, null) : null;
  const dailyLimit = dollars(p.daily_limit) ?? DEFAULT_DAILY_LIMIT;
  const batchMinutes = batchMinutesOf(p.batch_minutes) ?? DEFAULT_BATCH_MINUTES;
  const helperLimit = helperLimitOf(p.helper_limit) ?? DEFAULT_HELPER_LIMIT;
  const warmMinutes = warmMinutesOf(p.warm_minutes) ?? 0;
  const computer = computerOf(p.computer);
  const { system, onlyMine: onlyMyComputers } = engineLinesOf(p, "bot");
  return { runsOn, harness, model, billing, plan, dailyLimit, batchMinutes, helperLimit, warmMinutes, system, onlyMyComputers, computer };
}

/** Whether a bot's box is paid by a key, not a sign-in. A card's fallbacks are all sign-ins, so its own billing decides. */
const paidByKey = (props) => runSettings(props).billing !== "subscription";

/**
 * Whether a card asks to run on a lent computer (`runs_on: computer`). Never true of a Cloudflare card, and a
 * Cloudflare card is never this: the two are told apart by the one `runs_on` word. A harness a computer can't start
 * is still a computer's bot: it is refused there with a reason, never sent to Cloudflare or a webhook instead.
 */
function runsOnComputer(props) {
  if (!props || typeof props !== "object") return false;
  if (props.harness != null && !HARNESSES.includes(word(props.harness))) return false;
  return runSettings(props).runsOn === "computer";
}

/** Whether a card asks to run on Cloudflare with a harness v1 can start there. */
function runsOnCloudflare(props) {
  const settings = runSettings(props);
  // Never send a new client or a malformed harness through the Claude default.
  if (props?.harness != null && !HARNESSES.includes(word(props.harness))) return false;
  if (settings.harness === "antigravity") {
    const hasOwnAccount = /^[a-f0-9-]{36}$/.test(props.antigravity_account ?? "");
    const hasEnvironment = typeof props.environment === "string" && /^(@?[a-z0-9][a-z0-9._-]{0,63}\/)?[a-z0-9][a-z0-9-]{0,39}$/.test(props.environment);
    return settings.runsOn === "cloudflare" && props.billing === "subscription" &&
      /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(settings.model) &&
      (hasOwnAccount || hasEnvironment);
  }
  if (settings.harness === "codex" && (props.billing !== "subscription" || props.model !== settings.model)) return false;
  return settings.runsOn === "cloudflare" && CLOUD_HARNESSES.includes(settings.harness);
}

/** The model a fallback to Codex starts with when the card names none. */
const DEFAULT_FALLBACK_MODEL = "gpt-6.1-terra";
/** The model a fallback to Claude starts with when the card names none. */
const DEFAULT_CLAUDE_FALLBACK_MODEL = "claude-haiku-5-5";
/** The model a fallback to Antigravity starts with when the card names none it could be. */
const DEFAULT_GOOGLE_FALLBACK_MODEL = "gemini-4-neon-medium";
/** The `fallbacks:` words that name Antigravity. */
const GOOGLE_FALLBACKS = Object.freeze(["google", "antigravity"]);
/** The `fallback:` words that name Claude Code. */
const CLAUDE_FALLBACKS = Object.freeze(["claude", "claude-code", "claude-haiku"]);

const listWords = (value) =>
  (Array.isArray(value) ? value : typeof value === "string" ? value.replace(/^\s*\[|\]\s*$/g, "").split(",") : []).map(word).filter(Boolean);

/** The first model `fallback_model:` names that `provider` runs, or `otherwise`. */
function fallbackModel(p, provider, otherwise) {
  const named = listWords(p.fallback_model);
  // Antigravity's own model ids are not on our list; the account's sealed model list decides whether it may run one.
  if (provider === "google") return named.find((id) => modelOf(id) === null && /^[a-z0-9][a-z0-9._-]{0,127}$/.test(id)) ?? otherwise;
  return named.find((id) => modelOf(id)?.provider === provider) ?? otherwise;
}

/**
 * What a Cloudflare run starts when its own harness is unavailable, out of quota or keeps failing: the settings of the
 * card with Codex in place of its harness, or null. `antigravity` falls back to Codex unless the card says
 * `fallback: none`; another harness only when its card says `fallback: codex`. Codex falls back to Claude Code only
 * when its card says `fallback: claude` (or `claude-code`, `claude-haiku`).
 */
function fallbackOf(props) {
  const p = props && typeof props === "object" ? props : {};
  const settings = runSettings(p);
  if (settings.runsOn !== "cloudflare") return null;
  if (settings.harness === "codex") {
    return CLAUDE_FALLBACKS.includes(word(p.fallback)) ? fallbackSettings(settings, word(p.fallback), p) : null;
  }
  const said = word(p.fallback);
  const wanted = said === "codex" || (said === "" && settings.harness === "antigravity");
  if (!wanted) return null;
  return { ...settings, harness: "codex", model: fallbackModel(p, "openai", DEFAULT_FALLBACK_MODEL), billing: CHATGPT_SIGN_IN, plan: null };
}

/** One fallback harness's settings, from a `fallback:` word, or null for a word that names none. */
function fallbackSettings(settings, said, p) {
  if (CLAUDE_FALLBACKS.includes(said)) {
    return { ...settings, harness: "claude-code", model: fallbackModel(p, "anthropic", DEFAULT_CLAUDE_FALLBACK_MODEL), billing: CLAUDE_SIGN_IN, plan: null };
  }
  if (GOOGLE_FALLBACKS.includes(said)) {
    return { ...settings, harness: "antigravity", model: fallbackModel(p, "google", DEFAULT_GOOGLE_FALLBACK_MODEL), billing: ANTIGRAVITY_SIGN_IN, plan: null };
  }
  if (said !== "codex") return null;
  return { ...settings, harness: "codex", model: fallbackModel(p, "openai", DEFAULT_FALLBACK_MODEL), billing: CHATGPT_SIGN_IN, plan: null };
}

/**
 * The ranked fallbacks a Cloudflare run tries after the card's own harness, in order: the card's `fallbacks:` list
 * when it has one (its own harness, repeats and unknown words left out), otherwise `fallbackOf`'s one backup or none,
 * so a card with only `fallback:` keeps today's order exactly (SUPA-300).
 */
function fallbacksOf(props) {
  const p = props && typeof props === "object" ? props : {};
  const settings = runSettings(p);
  if (settings.runsOn !== "cloudflare") return [];
  if (p.fallbacks === undefined || p.fallbacks === null) {
    const one = fallbackOf(p);
    return one === null ? [] : [one];
  }
  const ranked = [];
  for (const said of listWords(p.fallbacks)) {
    const next = fallbackSettings(settings, said, p);
    if (next === null || next.harness === settings.harness || ranked.some((kept) => kept.harness === next.harness)) continue;
    ranked.push(next);
  }
  return ranked;
}

/**
 * Whether a bot runs on its environment's accounts before any sign-in of its own: only when its card has a `fallbacks:`
 * list (naming its own harness is enough), because it changes whose plan its work is billed to.
 */
function sharesAccounts(props) {
  return listWords(props?.fallbacks).some((said) => said !== "none");
}

/**
 * The Claude model a bot thinks with on our own models (`harness: pi`), from its card (Dev2, 2026-12-25: "it should run
 * whatever model is specified on the bots card"). A listed Claude model is run as named. A model of another provider,
 * which our road can't run, has the Claude model of its size, so no bot gets a smaller one than its card names. No
 * `model:` line, or one nobody lists, has the default every bot has.
 */
function ourModelOf(props) {
  const named = modelOf(props?.model);
  if (named === null) return DEFAULT_MODEL.anthropic;
  if (named.provider === "anthropic") return named.id;
  const tier = tierOf(named.id, modelOf);
  return CLASS_DEFAULTS.anthropic[tier === "ultra" ? "large" : tier];
}

/** Dollars, estimated at list price, for tokens in and out on `model`. Zero for a model not on the list. */
function costOf(model, tokensIn, tokensOut) {
  const found = modelOf(model);
  if (found === null) return 0;
  const cost = ((Number(tokensIn) || 0) * found.inPerM + (Number(tokensOut) || 0) * found.outPerM) / 1e6;
  return Math.round(cost * 10000) / 10000;
}

/** `1.2M`, `80K`, `950`: a token count, short. */
function tokenWords(count) {
  const n = Math.max(0, Math.round(Number(count) || 0));
  if (n >= 1e6) return `${Math.round(n / 1e5) / 10}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(n);
}

/** `$4.20`, `$10`. */
function money(amount) {
  const n = Math.round((Number(amount) || 0) * 100) / 100;
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

/** Made once: making one costs far more than using it, and `dayEnd` (`botState.js`) asks for about 27 days in a row. */
let easternDay = null;

/** The day a spend counts toward, as `YYYY-MM-DD` in Eastern time, so a limit resets at midnight where its people are. */
function spendDay(at = Date.now()) {
  easternDay ??= new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
  const parts = easternDay.formatToParts(new Date(at));
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

module.exports = {
  fallbackOf,
  fallbacksOf,
  sharesAccounts,
  DEFAULT_FALLBACK_MODEL,
  DEFAULT_CLAUDE_FALLBACK_MODEL,
  DEFAULT_GOOGLE_FALLBACK_MODEL,
  CLAUDE_SIGN_IN,
  CHATGPT_SIGN_IN,
  ANTIGRAVITY_SIGN_IN,
  RUNS_ON,
  HARNESSES,
  CLOUD_HARNESSES,
  COMPUTER_HARNESSES,
  ANY_COMPUTER,
  computerOf,
  runsOnComputer,
  BILLINGS,
  PLANS,
  MODELS,
  DEFAULT_MODEL,
  isOpenRouterId,
  DEFAULT_DAILY_LIMIT,
  MAX_DAILY_LIMIT,
  paidByKey,
  RAISE_STEP,
  MIN_HELPER_LIMIT,
  MAX_HELPER_LIMIT,
  DEFAULT_HELPER_LIMIT,
  helperLimitOf,
  BOXES,
  BOX_SCALING,
  boxFor,
  boxParts,
  MIN_BATCH_MINUTES,
  MAX_BATCH_MINUTES,
  DEFAULT_BATCH_MINUTES,
  MAX_WARM_MINUTES,
  warmMinutesOf,
  HARNESS_LABEL,
  BILLING_LABEL,
  PLAN_LABEL,
  modelOf,
  ourModelOf,
  providerOf,
  dollars,
  batchMinutesOf,
  runSettings,
  runsOnCloudflare,
  costOf,
  tokenWords,
  money,
  spendDay,
};

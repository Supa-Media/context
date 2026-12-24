"use strict";

/**
 * Model classes: the small, medium and large model of whatever harness a managed bot runs (Dev2, 2026-12-16: "we are
 * swapping between the harnesses small medium and large models ... claude haiku, gemini hydrogen and chatgpt luna are
 * in a similar class"). The bot's own `model:` runs the orchestrator, which sorts its inbox and gives each group of
 * work a class: small to answer a comment or a mail, medium for a small fix or a review, large for a feature. Each
 * helper then starts on that class's model, on the same harness and sign-in as the run.
 *
 * - `model_small:`, `model_medium:`, `model_large:` on the card name a class's model. A line the harness can't run is
 *   ignored.
 * - With no line, a class takes its provider's default below (Claude Code and Codex), and never one of a smaller class
 *   than the card's own `model:`: that model runs it instead (Seyi, 2026-12-24: "just use the model that is specified,
 *   dont downgrade to a dumber model"). So a smaller helper runs only where the card names it. Antigravity lists its
 *   models from the person's Google account, so its classes come from the card alone; a class with neither runs
 *   `model:`.
 *
 * - **Ultra** (Dev2, 2026-12-16: "the Ultra size fable 5.2 astra 6.3 type models that helpers should never use, mostly
 *   going based off pricing per token"): a model priced above `ULTRA_FROM_PER_M` per million input tokens. No class
 *   ever starts a helper on one, whatever the card says; only `model:`, the orchestrator, may run one.
 *
 * A model's class is read from its list price (`tierOf`), so a new model joins the right class by its price alone.
 *
 * Pure and dependency-free. Read by the gateway, which hands the classes to a run, and by the runner's helper pool.
 */

const MODEL_CLASSES = Object.freeze(["small", "medium", "large"]);

/** Dollars per million input tokens: up to `SMALL_UNTIL` is small, up to `MEDIUM_UNTIL` medium, then large. */
const SMALL_UNTIL_PER_M = 1;
const MEDIUM_UNTIL_PER_M = 3;
/** Above this a model is ultra, and never a helper's. */
const ULTRA_FROM_PER_M = 5;

/** A listed model's class by its input price, `ultra` above the line, or null for a model with no list price. */
function tierOf(id, modelOf) {
  const price = modelOf(id)?.inPerM;
  if (!Number.isFinite(price)) return null;
  if (price > ULTRA_FROM_PER_M) return "ultra";
  if (price > MEDIUM_UNTIL_PER_M) return "large";
  return price > SMALL_UNTIL_PER_M ? "medium" : "small";
}

/** Each provider's models by class, where this list knows them. */
const CLASS_DEFAULTS = Object.freeze({
  anthropic: Object.freeze({ small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-5" }),
  openai: Object.freeze({ small: "gpt-5.4-mini", medium: "gpt-5.4", large: "gpt-5.5" }),
  deepseek: Object.freeze({ small: "deepseek-flash", medium: "deepseek-flash", large: "deepseek-v4-pro" }),
});

/**
 * Codex runs on a ChatGPT sign-in, which lists its own models (Luna, Terra, Sol and Astra on Dec 17, 2026), not the
 * API's: helpers started on gpt-5.4-mini or gpt-5.5 there fail at once, as Antigravity's Codex fallback did. Every
 * class runs GPT-6 Luna (Dev2, 2026-12-17: "USE LUNA") where the card names no model it could run.
 */
const CODEX_DEFAULTS = Object.freeze({ small: "gpt-6-luna", medium: "gpt-6-luna", large: "gpt-6-luna" });

/** A model id as a card line may name one: no spaces, quotes or shell characters. */
const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const CODEX_ID = /^gpt-[a-z0-9][a-z0-9.-]{0,59}$/;

/**
 * Whether `id` can run on this harness for this provider. `modelOf` is the shared catalogue's lookup
 * (`botRunner.cjs`), passed in so this file stays independent of it.
 */
function runnable(id, { harness, provider, modelOf }) {
  if (typeof id !== "string" || !SAFE_ID.test(id)) return false;
  // Never an ultra model, by price, or by the names those carry where a harness lists models the catalogue doesn't.
  if (tierOf(id, modelOf) === "ultra" || /(^|[-.])(ultra|astra|fable)([-.]|$)/i.test(id)) return false;
  if (harness === "antigravity") return true;
  if (harness === "codex") return CODEX_ID.test(id);
  return modelOf(id)?.provider === provider;
}

/** Whether `id` is of a larger class than `than`, by list price. */
function larger(id, than, modelOf) {
  const [one, other] = [id, than].map((model) => MODEL_CLASSES.indexOf(tierOf(model, modelOf)));
  return other >= 0 && one > other;
}

/**
 * The model each class runs on, for a card's front matter `props` and its read settings (`runSettings`): always all
 * three classes, each a model id the harness can start. `provider` is the provider the settings bill.
 *
 * @returns {{small: string, medium: string, large: string}}
 */
function modelClassesOf(props, { harness, model, provider, modelOf }) {
  const p = props && typeof props === "object" ? props : {};
  const defaults = harness === "antigravity" ? {} : harness === "codex" ? CODEX_DEFAULTS : CLASS_DEFAULTS[provider] ?? {};
  const own = runnable(model, { harness, provider, modelOf }) ? model : null;
  const out = {};
  for (const size of MODEL_CLASSES) {
    const named = typeof p[`model_${size}`] === "string" ? p[`model_${size}`].trim() : "";
    // The default only where it is a step up from the card's own model, or the card's own may not run a helper.
    const unnamed = own && !larger(defaults[size], own, modelOf) ? own : defaults[size];
    const choice = [named, unnamed].find((id) => runnable(id, { harness, provider, modelOf }));
    out[size] = choice ?? null;
  }
  // Nothing runnable for a class, as with an ultra orchestrator: the nearest class that has a model stands in.
  for (const size of MODEL_CLASSES) {
    out[size] ??= out.large ?? out.medium ?? out.small ?? model;
  }
  return out;
}

/** A class name as an orchestrator writes it, or null. */
function modelClassOf(value) {
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  return MODEL_CLASSES.includes(word) ? word : null;
}

/** The classes as the container receives them (`HELPER_MODELS`), validated again on the way in, or null. */
function parseModelClasses(text) {
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object") return null;
    return MODEL_CLASSES.every((size) => typeof value[size] === "string" && SAFE_ID.test(value[size]))
      ? { small: value.small, medium: value.medium, large: value.large }
      : null;
  } catch {
    return null;
  }
}

module.exports = { MODEL_CLASSES, CLASS_DEFAULTS, ULTRA_FROM_PER_M, tierOf, modelClassesOf, modelClassOf, parseModelClasses };

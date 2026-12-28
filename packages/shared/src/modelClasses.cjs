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
 * - With no line, a class takes its provider's default below (Claude Code and Codex). Antigravity lists its models
 *   from the person's Google account, so its classes come from the card alone; a class with neither runs `model:`.
 * - `helper_models:` on the card says which of those classes helpers may use (Seyi, 2026-12-25). A fixed tier
 *   (`small`, `medium`, `large`) puts every helper on that class. A ceiling (`medium or less`, `sonnet or less`,
 *   `<= medium`, `up to medium`) keeps the classes at or below it. A floor (`medium or more`, `>= medium`) raises
 *   the ones below it. With no line, helpers may use any class at or below the card's own `model:`: a Sonnet card
 *   does not silently start a helper on Opus, and an Opus card still starts a small helper on Haiku.
 *
 * - **Ultra** (Dev2, 2026-12-16: "the Ultra size fable 5.2 astra 6.3 type models that helpers should never use, mostly
 *   going based off pricing per token"): a model priced above `ULTRA_FROM_PER_M` per million input tokens. No class
 *   ever starts a helper on one, whatever the card says; only `model:`, the orchestrator, may run one.
 *
 * `model_people:` (Seyi, 2026-12-27) is no class: it is the model a coordinator on a computer answers a person on, whatever
 * the classes say (`peopleModelOf`). No size is ever sorted onto it, and `helper_models:` does not move it.
 *
 * A model's class is read from its list price (`tierOf`), so a new model joins the right class by its price alone.
 *
 * Pure and dependency-free. Read by the gateway, which hands the classes to a run, and by the runner's helper pool.
 */

const MODEL_CLASSES = Object.freeze(["small", "medium", "large"]);

/** Family names a `helper_models:` line may use for the same three classes. */
const POLICY_WORDS = Object.freeze({
  small: "small", haiku: "small",
  medium: "medium", sonnet: "medium",
  large: "large", opus: "large",
});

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
 * class runs GPT-6 Luna unless the card names another (Dev2, 2026-12-17: "USE LUNA").
 */
const CODEX_DEFAULTS = Object.freeze({ small: "gpt-6-luna", medium: "gpt-6-luna", large: "gpt-6-luna" });

/** A model id as a card line may name one, a slash included (`z-ai/glm-5.4`): no spaces, quotes or shell characters. */
const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/;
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

/** A `helper_models:` word to `small`, `medium` or `large`, including Haiku, Sonnet and Opus, or null. */
function policyClass(value) {
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  return POLICY_WORDS[word] ?? null;
}

/** The card's named model for a class. */
function namedModelOf(props, size) {
  return typeof props[`model_${size}`] === "string" ? props[`model_${size}`].trim() : "";
}

/**
 * The floor and ceiling `helper_models:` allows, as indexes into `MODEL_CLASSES`. An unreadable line is ignored, so a
 * typo never fails a run: the default then applies.
 */
function helperModelsRange(props, model, modelOf) {
  const raw = typeof props.helper_models === "string" ? props.helper_models.trim().toLowerCase().replace(/\s+/g, " ") : "";
  const card = tierOf(model, modelOf);
  const cardCeiling = card === "small" || card === "medium" || card === "large" ? MODEL_CLASSES.indexOf(card) : MODEL_CLASSES.indexOf("large");
  const fallback = { floor: 0, ceiling: cardCeiling };
  if (!raw) return fallback;
  const ceilingOf = (word) => {
    const size = policyClass(word);
    return size ? { floor: 0, ceiling: MODEL_CLASSES.indexOf(size) } : null;
  };
  const floorOf = (word) => {
    const size = policyClass(word);
    return size ? { floor: MODEL_CLASSES.indexOf(size), ceiling: MODEL_CLASSES.indexOf("large") } : null;
  };
  const less = /^(?:<=\s*|up to\s+)(.+)$/.exec(raw) ?? /^(.+?)\s+or less$/.exec(raw);
  if (less) return ceilingOf(less[1]) ?? fallback;
  const more = /^(?:>=\s*)(.+)$/.exec(raw) ?? /^(.+?)\s+or more$/.exec(raw);
  if (more) return floorOf(more[1]) ?? fallback;
  const fixed = policyClass(raw);
  if (!fixed) return fallback;
  const at = MODEL_CLASSES.indexOf(fixed);
  return { floor: at, ceiling: at };
}

/** The class a requested size runs as, after the card's `helper_models:` floor and ceiling. */
function clampClass(size, range) {
  const at = MODEL_CLASSES.indexOf(size);
  if (at < 0) return size;
  return MODEL_CLASSES[Math.min(range.ceiling, Math.max(range.floor, at))];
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
  const out = {};
  for (const size of MODEL_CLASSES) {
    const named = namedModelOf(p, size);
    const choice = [named, defaults[size]].find((id) => runnable(id, { harness, provider, modelOf }));
    // With nothing runnable for a class, its helpers run the orchestrator's model, unless that one is ultra: then the
    // nearest class that has a model stands in.
    out[size] = choice ?? null;
  }
  const fallback = runnable(model, { harness, provider, modelOf }) ? model : null;
  for (const size of MODEL_CLASSES) {
    out[size] ??= fallback ?? out.large ?? out.medium ?? out.small ?? model;
  }
  const range = helperModelsRange(p, model, modelOf);
  const clamped = {};
  for (const size of MODEL_CLASSES) clamped[size] = out[clampClass(size, range)];
  return clamped;
}

/** The card's `model_people:`, or null for a card that names none, or one this harness can't run. */
function peopleModelOf(props, { harness, provider, modelOf }) {
  const named = typeof props?.model_people === "string" ? props.model_people.trim() : "";
  return runnable(named, { harness, provider, modelOf }) ? named : null;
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

module.exports = {
  MODEL_CLASSES, CLASS_DEFAULTS, ULTRA_FROM_PER_M, tierOf, helperModelsRange,
  modelClassesOf, peopleModelOf, modelClassOf, parseModelClasses,
};

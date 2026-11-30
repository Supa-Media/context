/**
 * Tex's model steps, as the contract carries them (`texSteps.generated.json`, written by
 * `scripts/tex-contract/snapshot.mjs` from Tex's config). The staff console's AI costs page groups spend by these ids.
 * Same shape as Tex's own `texSteps.cjs`, which reads its config live.
 */
"use strict";

const SNAPSHOT = require("./texSteps.generated.json");

const TEX_STEPS = Object.freeze(SNAPSHOT.steps.map((step) => Object.freeze({ ...step })));
/** Each step that is on and the model key it falls back to. */
const FALLBACKS = Object.freeze(SNAPSHOT.fallbacks.map((pair) => Object.freeze([...pair])));

/**
 * The first step that is on and runs this model key, or else falls back to it, or else any step (off included) that
 * runs it, so spend from before a step was turned off still lands on Tex; null when none does.
 */
function texStepForModel(model) {
  const step = TEX_STEPS.find((s) => s.on && s.model === model);
  if (step) return step.id;
  const falls = FALLBACKS.find(([, key]) => key === model);
  if (falls) return falls[0];
  const off = TEX_STEPS.find((s) => s.model === model);
  return off ? off.id : null;
}

module.exports = { TEX_STEPS, FALLBACKS, texStepForModel };

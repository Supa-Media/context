// Record "on" for an app this workspace already uses, before that app starts
// off for everyone nobody has chosen for (`ui.startsOff`). Run for each
// workspace by `scripts/keep-app-on.mjs`. A choice already made is never
// changed, and running it again changes nothing.
import { isDecided, readEnablement, resolveContextPlugins, setPluginEnabled } from "../plugins/enablement.js";
import { appStates } from "./tellOff.js";
import { contextPluginById } from "../plugins/catalog.js";

/**
 * `{outcome, told}`. With `dryRun` nothing is written and nobody is told. `outcome` is:
 *  - `chosen`: somebody turned it on or off already;
 *  - `unreadable`: the settings can't be read, so nothing is known or changed;
 *  - `unused`: the workspace has nothing of the app's;
 *  - `used`: it has, so "on" is recorded;
 *  - `unanswered`: its object couldn't say, so "on" is recorded rather than risk hiding work.
 * `told` is whether the object that runs the app's timed work took the switches as the file now has them.
 * @returns {Promise<{outcome: "chosen" | "unreadable" | "unused" | "used" | "unanswered", told: boolean}>}
 */
export async function keepAppOn(store, app, { dryRun = true } = {}) {
  const id = "context-app-" + app;
  if (!contextPluginById(id)) throw new Error("unknown app");
  const state = await readEnablement(store);
  if (state.error) return { outcome: "unreadable", told: false };
  const chosen = isDecided(state.decisions, id);
  const outcome = chosen ? "chosen" : await usedHere(store, app);
  if (dryRun || outcome === "unused") return { outcome, told: false };
  if (!chosen) await setPluginEnabled(store, id, true, { undecidedOnly: true });
  return { outcome, told: await tell(store) };
}

/** @returns {Promise<"used" | "unused" | "unanswered">} */
async function usedHere(store, app) {
  try {
    const answer = await store.objectFacts?.({ ask: "appUsed", app });
    if (answer?.served === true && typeof answer.used === "boolean") return answer.used ? "used" : "unused";
  } catch {
    // An object that can't be reached has not said no.
  }
  return "unanswered";
}

async function tell(store) {
  const { plugins, error } = await resolveContextPlugins(store);
  if (error !== null) return false;
  const states = appStates(plugins.map(({ manifest, enabled }) => ({ id: manifest.id, enabled })));
  try {
    return (await store.objectFacts?.({ ask: "appsOff", ...states }))?.served === true;
  } catch {
    return false;
  }
}

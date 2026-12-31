// Clear the "on" a job recorded for an app, so the workspace is undecided about
// it again and takes the app's default (`ui.startsOff`). Run for each workspace
// by `scripts/clear-app-on.mjs`, before the app starts off: after that it clears
// nothing and only tells each object its switches. A choice a person made is never changed, and
// running it again changes nothing.
import { readEnablement, resolveContextPlugins, undecide } from "../plugins/enablement.js";
import { appStates } from "./tellOff.js";
import { startsOff } from "./catalog.js";
import { contextPluginById } from "../plugins/catalog.js";

/**
 * `{outcome, uses, told}`. With `dryRun` nothing is written and nobody is told. `outcome` is how the app's switch was found:
 *  - `undecided`: nobody has chosen, and nothing was recorded;
 *  - `recorded`: "on" is recorded, and nobody ever turned the app back on: cleared;
 *  - `turnedOn`, `turnedOff`: a person's own choice, left alone;
 *  - `unreadable`: the settings can't be read, so nothing is known or changed;
 *  - `unanswered`: "on" is recorded, and the object couldn't say whether a person did it: left alone.
 * `uses` names what of the app's this workspace has (an app's `used()`, `objectFacts.js`), or is null where its object
 * couldn't say. `told` is whether the object that runs the app's timed work took the switches as the file now has them.
 * @returns {Promise<{outcome: "undecided" | "recorded" | "turnedOn" | "turnedOff" | "unreadable" | "unanswered", uses: string[] | null, told: boolean}>}
 */
export async function clearAppOn(store, app, { dryRun = true } = {}) {
  const id = "context-app-" + app;
  if (!contextPluginById(id)) throw new Error("unknown app");
  const used = await ask(store, { ask: "appUsed", app });
  const uses = Array.isArray(used?.uses) ? used.uses : null;
  const { decisions, error } = await readEnablement(store);
  if (error) return { outcome: "unreadable", uses, told: false };
  const outcome = decisions.disabled.includes(id) ? "turnedOff" : decisions.enabled.includes(id) ? await whoTurnedOn(store, app) : "undecided";
  if (dryRun) return { outcome, uses, told: false };
  if (outcome === "recorded") await undecide(store, id);
  return { outcome, uses, told: await tell(store) };
}

/** The object keeps when an app was turned back on, and has no time for one that was on all along (`workspaceStore/appsOff.js`). */
async function whoTurnedOn(store, app) {
  // Once the app starts off, every "on" may be a person's, and the object can't always tell which.
  if (startsOff(app)) return "turnedOn";
  const answer = await ask(store, { ask: "appsOff" });
  if (!Array.isArray(answer?.turnedOn)) return "unanswered";
  return answer.turnedOn.includes(app) ? "turnedOn" : "recorded";
}

async function tell(store) {
  const { plugins, error } = await resolveContextPlugins(store);
  if (error !== null) return false;
  return (await ask(store, { ask: "appsOff", ...appStates(plugins.map(({ manifest, enabled }) => ({ id: manifest.id, enabled }))) })) !== null;
}

/** The object's answer, or null where it has none: an object that can't be reached has not said no. */
async function ask(store, request) {
  try {
    const answer = await store.objectFacts?.(request);
    return answer?.served === true ? answer : null;
  } catch {
    return null;
  }
}

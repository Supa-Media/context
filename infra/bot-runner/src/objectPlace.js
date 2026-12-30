/** The one place this Worker makes a stub: every object is in eastern North America (`scripts/check-durable-object-location.mjs`). */
export function objectOf(env, name) {
  return env.BOT_RUNNER_DO.get(env.BOT_RUNNER_DO.idFromName(name), { locationHint: "enam" });
}

/** The string id of a named object, for a caller that reopens it with `objectById` (`qaDriver.js`). */
export function objectIdOf(env, name) {
  return env.BOT_RUNNER_DO.idFromName(name).toString();
}

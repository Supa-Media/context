/** The one place this Worker makes a stub: every object is in eastern North America (`scripts/check-durable-object-location.mjs`). */
export function objectOf(env, name) {
  return env.BOT_RUNNER_DO.get(env.BOT_RUNNER_DO.idFromName(name), { locationHint: "enam" });
}

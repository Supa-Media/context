/**
 * Calls to the bot runner Worker (`infra/bot-runner`) over its service binding, `BOT_RUNNER`. The runner has no
 * public address: only this gateway, bound to it in the same account, reaches it. Names, ids and counts go over;
 * the only secret that ever does is a run's own credential and grant, in `gate.js`'s answer to the runner, never here.
 */

const RUNNER_TIMEOUT_MS = 20_000;

/** Whether this deployment has a runner bound (production and staging; never a preview). */
export function runnerBound(env) {
  return typeof env?.BOT_RUNNER?.fetch === "function";
}

/** POSTs `body` to the runner's `path`; resolves its JSON, or null when it is not bound or did not answer. */
export async function callRunner(env, path, body, { timeoutMs = RUNNER_TIMEOUT_MS } = {}) {
  if (!runnerBound(env)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await env.BOT_RUNNER.fetch(`https://bot-runner${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const parsed = await response.json().catch(() => null);
    return parsed !== null && typeof parsed === "object" ? { status: response.status, ...parsed } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

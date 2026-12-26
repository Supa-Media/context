/**
 * One Claude request on an environment's saved Claude sign-ins, each tried in turn (`environmentSignIns.js`): one at its
 * limit rests, one refused gives way to the next, and a request that may have run is never sent again. The caller has
 * decided that this person's environment may be spent; nothing here asks. A sign-in is in one outgoing header and
 * nowhere else.
 */

import { PLAN_FORWARDED_HEADERS, PLAN_SIGN_IN_BETA } from "../../../../packages/shared/src/texContract/planModel.cjs";
import { openEnvironmentClaude, restEnvironmentAccount } from "../botRunner/environmentSignIns.js";

/** Sign-ins tried for one request. */
const MAX_TRIES = 5;
const MIN_REST_MS = 60_000;
const MAX_REST_MS = 8 * 24 * 60 * 60 * 1000;

/** The headers Anthropic is sent, out of the ones the coding tool wrote; `signIn` adds the mark a sign-in needs. */
export function claudeHeaders(given, { signIn }) {
  const headers = new Headers({ "content-type": "application/json", "anthropic-version": "2023-06-01" });
  for (const name of PLAN_FORWARDED_HEADERS) if (given.has(name)) headers.set(name, given.get(name));
  const betas = (headers.get("anthropic-beta") ?? "").split(",").map((each) => each.trim()).filter(Boolean);
  const kept = signIn ? [...new Set([...betas, PLAN_SIGN_IN_BETA])] : betas.filter((each) => each !== PLAN_SIGN_IN_BETA);
  if (kept.length > 0) headers.set("anthropic-beta", kept.join(","));
  else headers.delete("anthropic-beta");
  return headers;
}

/** How long a plan at its limit rests, as Anthropic's own headers say; null when they don't say the plan is at one. */
function restFor(response, now) {
  if (response.headers.get("anthropic-ratelimit-unified-status") !== "rejected") return null;
  const reset = Number(response.headers.get("anthropic-ratelimit-unified-reset")) * 1000;
  return Number.isFinite(reset) && reset > now ? { durationMs: Math.min(Math.max(reset - now, MIN_REST_MS), MAX_REST_MS) } : {};
}

/** `{response, secrets}`, the last answer there was, or null when no sign-in could be used. Throws as `send` does. */
export async function withClaudeSignIn(store, environment, { bot, now, send }) {
  const tried = [];
  let last = null;
  while (tried.length < MAX_TRIES) {
    const opened = await openEnvironmentClaude(store, environment, { bot, excludeAccounts: tried, now: now() });
    if (opened === null) break;
    tried.push(opened.account);
    await last?.response.body?.cancel().catch(() => null);
    last = { response: await send("authorization", `Bearer ${opened.token}`), secrets: [opened.token] };
    // Another of their sign-ins is tried only where this one, not the request, is what was refused.
    if (![401, 403, 429].includes(last.response.status)) return last;
    const rest = last.response.status === 429 ? restFor(last.response, now()) : null;
    if (rest !== null) await restEnvironmentAccount(store, environment, "claude-code", opened.account, { now: now(), ...rest }).catch(() => null);
  }
  return last;
}

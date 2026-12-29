/**
 * `bot_run` operations for an environment's model sign-ins (SUPA-300; `environmentSignIns.js`), through the app's
 * `/app/bots/run` and the MCP door alike (`appRoute.js` `runAct`). They mirror a bot's own sign-in steps and name the
 * environment by one of the person's bots whose folder holds it, as the network secret operations do:
 *
 * - `{op: "environment-status", bot, environment}` → `{environment, signIns: [{harness, connected, updatedAt,
 *   connectedCount, healthyCount, resting, accounts: [{account, connected, connectedAt, updatedAt, resting,
 *   restingUntil}]}]}`: the check. Never a token or a provider account id.
 * - `{op: "environment-login-start", bot, environment, harness, account?}` → Claude (`claude-code`): `{loginId, url,
 *   account?}`; Codex: `{code, loginId, url, expires?, account?}`, the OpenAI device code; Antigravity: `{state:
 *   "pending", loginId, url, expires?, account?}`. The provider's private handoff, for the person alone.
 * - `{op: "environment-login-finish", bot, environment, harness, account?, loginId, code?}` → `{state: "connected",
 *   account, models?, quota?}` or `{state: "pending"}` (Codex or Antigravity, until approved). Claude takes the `code`
 *   its page showed the person; Codex takes `loginId` only; Antigravity takes `loginId` and optional single-use `code`.
 *   Omitting `account` appends the next free slot (`account-1`, `account-2`, ...); passing an existing `account`
 *   replaces/re-auths that slot.
 * - `{op: "environment-disconnect", bot, environment, harness, account?}` → `{ok, removed, account?, removedAccounts}`.
 *   Passing `account` disconnects only that slot; omitting it disconnects all live slots for that harness.
 *
 * Only the environment's owner, in the workspace whose vault holds it: the bot must be the caller's own, and the
 * environment's note must be there in that person's bots folder for the session to read
 * (`bots/<owner>/environments/<name>.md`). Every vault step then matches the caller's own entries only. With
 * `CONTEXT_BOT_ENVIRONMENT_SIGN_INS=off` every operation is refused.
 */

import { readNoteForGateway } from "../tools/dispatch.js";
import { disconnectEnvironmentOpenRouter, environmentOpenRouterFacts, shareEnvironmentOpenRouter } from "./environmentOpenRouter.js";
import { environmentOf } from "./environment.js";
import {
  ENVIRONMENT_HARNESSES,
  disconnectEnvironmentSignIn,
  environmentSignInFacts,
  environmentSignInsOn,
  findEnvironmentAntigravityByLoginId,
  loginBoxOf,
  saveEnvironmentAntigravity,
  saveEnvironmentClaude,
  saveEnvironmentCodex,
  validAccount,
} from "./environmentSignIns.js";
import { callRunner } from "./runnerClient.js";

export const ENVIRONMENT_SIGN_IN_OPS = Object.freeze(["environment-status", "environment-login-start", "environment-login-finish", "environment-disconnect", "environment-openrouter-share"]);
const FIELDS = {
  "environment-status": ["environment"],
  "environment-openrouter-share": ["environment", "recipient", "allow"],
  "environment-login-start": ["environment", "harness", "account"],
  "environment-login-finish": ["environment", "harness", "account", "loginId", "code"],
  "environment-disconnect": ["environment", "harness", "account"],
};
const ENVIRONMENT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const CLAUDE_LOGIN_ID = /^[a-z0-9]{8,64}$/;
const CODEX_LOGIN_ID = /^[a-f0-9]{32}$/;
const AGY_LOGIN_ID = /^[a-f0-9]{32}$/;
const AGY_CODE = /^[A-Za-z0-9/_.+~=-]{12,300}$/;
const CODE = /^[\x21-\x7e]{4,512}$/;
const DEVICE_CODE = /^[A-Z0-9]{4,6}-[A-Z0-9]{4,6}$/;

/** Whether `ask` is one of these operations (checked before a harness switch, which also carries `harness`). */
export function isEnvironmentSignInAsk(ask) {
  return ask !== null && typeof ask === "object" && ENVIRONMENT_SIGN_IN_OPS.includes(ask.op);
}

/** The ask's shape: known keys only, a valid environment name, a harness an environment holds, optional account slot. */
export function validEnvironmentSignInAsk(ask) {
  const keys = FIELDS[ask?.op];
  if (!keys || Object.keys(ask).some((key) => !["op", "bot", ...keys].includes(key))) return false;
  if (typeof ask.environment !== "string" || !ENVIRONMENT.test(ask.environment)) return false;
  if (ask.op === "environment-status") return true;
  if (ask.op === "environment-openrouter-share") return typeof ask.allow === "boolean" && typeof ask.recipient === "string"
    && /^@?[a-z0-9][a-z0-9._-]{0,63}$/i.test(ask.recipient) && !ask.recipient.includes("..");
  if (ask.harness === "openrouter") return ask.op === "environment-disconnect" && ask.account === undefined;
  if (!ENVIRONMENT_HARNESSES.includes(ask.harness)) return false;
  if (ask.account !== undefined && !validAccount(ask.account)) return false;
  if (ask.op !== "environment-login-finish") return true;
  if (ask.harness === "codex") return ask.code === undefined && typeof ask.loginId === "string" && CODEX_LOGIN_ID.test(ask.loginId);
  if (ask.harness === "antigravity") {
    return (
      typeof ask.loginId === "string" &&
      AGY_LOGIN_ID.test(ask.loginId) &&
      (ask.code === undefined || (typeof ask.code === "string" && AGY_CODE.test(ask.code.trim())))
    );
  }
  return typeof ask.loginId === "string" && CLAUDE_LOGIN_ID.test(ask.loginId) && typeof ask.code === "string" && CODE.test(ask.code.trim());
}

const ok = (body) => [body, 200];
const refused = (message) => [{ error: "refused", message }, 409];

/**
 * One operation, after `runAct` checked the session's scopes and who may take it: `card` is the caller's own bot,
 * `store.actor` the caller. `readNote` is injectable for the tests.
 */
export async function environmentSignInAct(ask, store, session, env, card, { readNote = readNoteForGateway, callWorkspace } = {}) {
  if (!environmentSignInsOn(env)) return refused("Environment sign-ins are off in this deployment.");
  if (card === null || card?.mine !== true) return refused("Choose one of your own bots, then its environment.");
  const userId = store?.actor?.userId;
  const workspaceId = store?.actor?.workspaceId;
  if (typeof userId !== "string" || userId === "" || typeof workspaceId !== "string" || workspaceId === "") return refused("Sign in again, then try again.");
  // The environment must be the caller's own, read as them from their bots folder: never one named by text alone.
  const found = await environmentOf({ props: { environment: ask.environment }, path: card.path }, { store, session, readNote }).catch(() => ({ skip: "no environment" }));
  if (found.skip || found.environment?.name !== ask.environment) return refused(`No ${ask.environment} environment is in your bots folder.`);
  const environment = found.environment.name;
  log({ op: ask.op, workspaceId, bot: ask.bot, harness: ask.harness ?? null, account: ask.account ?? null });

  if (ask.op === "environment-status") return ok({ environment, openRouter: await environmentOpenRouterFacts(store, environment), signIns: await environmentSignInFacts(store, environment) });
  if (ask.op === "environment-openrouter-share") {
    const done = await shareEnvironmentOpenRouter(store, env, environment, ask.recipient, ask.allow, callWorkspace);
    return done.error ? refused(done.error) : ok(done);
  }
  if (ask.op === "environment-disconnect") {
    if (ask.harness === "openrouter") return ok(await disconnectEnvironmentOpenRouter(store, environment));
    const done = await disconnectEnvironmentSignIn(store, environment, ask.harness, { account: ask.account }).catch(() => ({ error: "The vault couldn't be reached. Try again." }));
    return done.error ? refused(done.error) : ok(done);
  }
  const box = await loginBoxOf(store, environment, ask.harness, ask.account);
  if (box === null) return refused("Sign in again, then try again.");
  const where = { workspaceId, bot: box };
  const echoAccount = ask.account !== undefined ? { account: ask.account } : {};
  if (ask.harness === "antigravity") {
    const call = (body) => callRunner(env, "/antigravity", { ...where, owner: userId, ...body }, { timeoutMs: 140_000 });
    if (ask.op === "environment-login-start") {
      const loginId = crypto.randomUUID().replaceAll("-", "");
      const result = await call({ op: "login-start", loginId });
      if (result?.state !== "pending" || typeof result.url !== "string") {
        return refused("Google sign-in couldn't be started. Try again.");
      }
      return ok({
        state: "pending",
        loginId,
        url: result.url,
        ...(Number.isFinite(result.expires) ? { expires: result.expires } : {}),
        ...echoAccount,
      });
    }
    const trimmedCode = typeof ask.code === "string" ? ask.code.trim() : undefined;
    if (!trimmedCode) {
      const saved = await findEnvironmentAntigravityByLoginId(store, environment, ask.loginId).catch(() => null);
      if (saved) return ok({ state: "connected", account: saved.account, models: saved.models, quota: saved.quota });
    }
    const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    const result = await call({ op: "login-finish", loginId: ask.loginId, key, ...(trimmedCode ? { code: trimmedCode } : {}) });
    if (result?.state === "pending") return ok({ state: "pending" });
    if (["expired", "denied", "cancelled"].includes(result?.state)) return ok({ state: result.state });
    if (result?.state !== "connected") return refused("Google sign-in failed. Start a new sign-in.");
    const saved = await saveEnvironmentAntigravity(store, environment, key, result, { account: ask.account, loginId: ask.loginId }).catch(() => ({ error: "The vault couldn't be reached. Sign in again." }));
    return saved.error ? refused(saved.error) : ok({ state: "connected", account: saved.account, models: saved.models, quota: saved.quota });
  }
  if (ask.harness === "codex") {
    if (ask.op === "environment-login-start") {
      const started = await callRunner(env, "/codex/start", { ...where, owner: userId }, { timeoutMs: 65_000 });
      if (started?.status !== 200 || typeof started.code !== "string" || !DEVICE_CODE.test(started.code) || typeof started.loginId !== "string" || !CODEX_LOGIN_ID.test(started.loginId)) {
        return refused("ChatGPT sign-in didn't start. Try again.");
      }
      return ok({ code: started.code, loginId: started.loginId, url: "https://auth.openai.com/codex/device", ...(Number.isFinite(started.expires) ? { expires: started.expires } : {}), ...echoAccount });
    }
    const result = await callRunner(env, "/codex/check", { ...where, owner: userId, loginId: ask.loginId });
    if (result?.status !== 200) return refused("Couldn't check the sign-in. Try again with the same loginId.");
    if (result.state === "pending") return ok({ state: "pending" });
    const saved = result.state === "connected"
      ? await saveEnvironmentCodex(store, environment, result, { account: ask.account }).catch(() => ({ ok: false, account: null }))
      : { ok: false, account: null };
    if (!saved.ok) return refused("Sign-in ended. Enable device login in ChatGPT and try again.");
    return ok({ state: "connected", account: saved.account });
  }
  if (ask.op === "environment-login-start") {
    const answer = await callRunner(env, "/login/start", where, { timeoutMs: 90_000 });
    if (answer === null || typeof answer.url !== "string" || typeof answer.loginId !== "string") return refused("Claude's sign-in couldn't be started. Try again.");
    return ok({ loginId: answer.loginId, url: answer.url, ...echoAccount });
  }
  const answer = await callRunner(env, "/login/finish", { ...where, loginId: ask.loginId, code: ask.code.trim() }, { timeoutMs: 90_000 });
  if (answer === null || typeof answer.token !== "string") return refused("That code didn't work. Start the sign-in again.");
  const saved = await saveEnvironmentClaude(store, environment, answer.token, { account: ask.account }).catch(() => ({ error: "The vault couldn't be reached. Sign in again." }));
  return saved.error ? refused(saved.error) : ok({ state: "connected", account: saved.account });
}

/** Ids only: never a token, a code or a login link. */
function log(fields) {
  try {
    console.log(JSON.stringify({ event: "bot_run_environment_sign_in", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}

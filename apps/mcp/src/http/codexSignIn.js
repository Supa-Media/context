/**
 * One Codex request on an environment's saved ChatGPT sign-in (`environmentSignIns.js`; docs/decisions/app-and-console/
 * computer-logins.md). The caller has decided that this person's environment may be spent; nothing here asks. A sign-in is
 * in one outgoing header and nowhere else.
 *
 * THE WAY OUT. ChatGPT turns away requests that come straight from a Worker, so these go through the bot runner's private
 * ChatGPT container, over the binding this gateway already has (`infra/bot-runner/src/codexTransport.js`). `codexWayOut` is
 * the one place that says so.
 *
 * WHICH SIGN-IN. The one this bot is on until that one is at its limit: a conversation holds pieces only its own account
 * can read, so nothing is moved to another while a request is on its way. A limit is OpenAI's own word for a used-up plan;
 * any other "too many requests" passes within a minute or so. Codex tries five times and then ends its run, so the
 * request waits here first and is sent again; only one refused all along is handed back. A new turn waits further on, in
 * the one line all bots on the account share (`infra/bot-runner/src/codexLine.js`), and not here again.
 */

import { codexFetch } from "../botRunner/codexVault.js";
import { sha256Hex } from "../controlPlane.js";
import { ENVIRONMENT_ACCOUNT_BUSY_MS, ENVIRONMENT_ACCOUNT_REST_MS, environmentSignInFacts, openEnvironmentCodex, restEnvironmentAccount } from "../botRunner/environmentSignIns.js";
import { runnerBound } from "../botRunner/runnerClient.js";

export const CHATGPT_HOST = "chatgpt.com";
/** What the computer's Codex believes its account is called (`apps/machine-runner/src/logins.rs`). */
export const MADE_UP_ACCOUNT = "context-adds-this";
const ACCOUNTS = "/backend-api/wham/accounts/check";
const CODEX_PATHS = new Map([["/backend-api/codex/responses", "POST"], ["/backend-api/codex/responses/compact", "POST"], ["/backend-api/codex/models", "GET"], [ACCOUNTS, "GET"]]);

/** Whether a sign-in may be sent there: asking a model, listing them, and finding the account, never the account's own pages. */
export const codexAddress = (url, method) => CODEX_PATHS.get(url.pathname) === method && /^(\?client_version=[0-9A-Za-z.-]{1,40})?$/.test(url.search);

/** Sends one finished request to ChatGPT, or null where this deployment has no way to (a preview, a self-hosted install). */
export const codexWayOut = (env) => (runnerBound(env) ? (url, init) => env.BOT_RUNNER.fetch(url, init) : null);

/**
 * The headers ChatGPT is sent, out of the ones Codex wrote. A computer has whichever Codex its person installed, and some
 * of these say how that version wrote its body, so its own families pass whole. Never which account, or how it is routed:
 * Context says those.
 */
const FORWARDED = /^(user-agent|accept|version|originator|content-type|content-encoding|openai-beta|session[_-]id|conversation_id|thread-id|x-client-request-id|x-(codex|openai)-[a-z0-9-]+)$/;
const ROUTE = "x-openai-account-routing-override";

function codexHeaders(given, { token, codexAccount, route }) {
  const headers = new Headers({ "x-context-chosen": "1" });
  for (const [name, value] of given) if (FORWARDED.test(name) && name !== ROUTE) headers.set(name, value);
  headers.set("authorization", `Bearer ${token}`);
  headers.set("chatgpt-account-id", codexAccount);
  if (route !== "NO_CONSTRAINT") headers.set(ROUTE, route);
  return headers;
}

/** How long ChatGPT's word on an account is kept: it is asked before every use, and a run makes hundreds. */
const KEPT_MS = 10 * 60_000;
const KEPT_MAX = 500;
/** The sign-in's hash, never the sign-in → what ChatGPT said of its account. */
const kept = new Map();
export const forgetAccounts = () => kept.clear();
const keyOf = (token) => sha256Hex(`Bearer ${token}`);

/** `fetcher`, with a good answer about an account used again for a while. Nothing else is kept. */
const withKeptAccounts = (fetcher, now) => async (url, init) => {
  if (url !== `https://${CHATGPT_HOST}${ACCOUNTS}`) return await fetcher(url, init);
  const key = await sha256Hex(new Headers(init.headers).get("authorization"));
  const held = kept.get(key);
  if (held !== undefined && held.until > now()) return Response.json(held.said);
  kept.delete(key);
  const response = await fetcher(url, init);
  if (!response.ok) return response;
  const { accounts } = await response.json();
  // Only what decides whether it may be used: no name or address of a person.
  const said = { accounts: (Array.isArray(accounts) ? accounts : []).map((each) => ({ id: each?.id, is_deactivated: each?.is_deactivated, workspace_backend_origin: each?.workspace_backend_origin, account_routing_override: each?.account_routing_override })) };
  if (kept.size >= KEPT_MAX) kept.delete(kept.keys().next().value);
  kept.set(key, { said, until: now() + KEPT_MS });
  return Response.json(said);
};

/** How long a used-up plan rests, from OpenAI's refusal; null when that isn't what it says. */
function restFor(text, now) {
  let error;
  try {
    ({ error } = JSON.parse(text));
  } catch {
    return null;
  }
  if (error?.type !== "usage_limit_reached") return null;
  const left = Number.isFinite(error.resets_at) ? error.resets_at * 1000 - now : Number(error.resets_in_seconds) * 1000;
  return left > 0 ? Math.min(Math.max(left, 60_000), 8 * 24 * 60 * 60_000) : ENVIRONMENT_ACCOUNT_REST_MS;
}

/**
 * Why ChatGPT was busy, for the log: its own code words, the numbers it gave and how large the request was. Never its
 * sentence, which names the account.
 */
export function busyWhy(text, response, bytes) {
  let error;
  let shape;
  try {
    const said = JSON.parse(text);
    error = said?.error;
    shape = Object.keys(said ?? {}).slice(0, 5).filter((key) => /^[a-z_]{1,40}$/.test(key)).join(" ");
  } catch {
    // Not its usual answer: the size and the wait still say something.
  }
  const word = (value) => (typeof value === "string" && /^[a-z_]{1,40}$/.test(value) ? value : undefined);
  const count = (value) => (/^\d{1,12}$/.test(value ?? "") ? Number(value) : undefined);
  const said = (name) => count(new RegExp(`\\b${name}:? (\\d[\\d,]*)`, "i").exec(typeof error?.message === "string" ? error.message : "")?.[1].replaceAll(",", ""));
  return { shape, type: word(error?.type), code: word(error?.code), limit: said("limit"), used: said("used"), requested: said("requested"), retryAfter: count(response.headers.get("retry-after")), bytes };
}

/** How often a request that came at a busy minute is sent again, and how long one wait may be. Codex waits for a first byte. */
const BUSY_TRIES = 3;
const BUSY_WAIT_MS = 65_000;

/** What `retry-after` asks for, a minute when it says nothing, and up to ten seconds more so those refused together don't come back together. */
function busyWait(response, now) {
  const said = response.headers.get("retry-after");
  const seconds = Number(said ?? NaN);
  const asked = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(said ?? "") - now;
  return Math.min(Number.isFinite(asked) ? Math.max(asked, 1000) : 60_000, BUSY_WAIT_MS) + Math.random() * 10_000;
}

/** A wait that ends at once with its run. */
const waitOr = (signal) => (ms) => new Promise((resolve) => {
  const done = () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", done);
    resolve();
  };
  const timer = setTimeout(done, ms);
  if (signal?.aborted) done();
  else signal?.addEventListener("abort", done, { once: true });
});

/**
 * `{response, secrets}`, or null when no sign-in could be used. `send(headers)` sends the request once with them, and
 * throws as it does. A request ChatGPT refused to sign in never ran, so it alone is sent a second time, on a renewed one.
 */
export async function withCodexSignIn(store, environment, { env, bot, own = false, now, given, bytes, fetcher, send, signal, wait = waitOr(signal) }) {
  const open = () => openEnvironmentCodex(store, environment, withKeptAccounts(codexFetch(env, fetcher), now), undefined, { bot, now: now() });
  let busy = 0;
  let again = false;
  for (;;) {
    let opened = await open();
    if (opened === null) {
      // Two requests that renew one sign-in at the same moment: the one that lost reads what the other saved.
      const facts = (await environmentSignInFacts(store, environment, { now: now() })).find((each) => each.harness === "codex");
      if (!facts?.healthyCount) {
        // Every one rests. A minute's rest is waited for, a used-up plan's is not.
        const until = Math.min(...(facts?.accounts ?? []).filter((each) => each.connected && each.resting).map((each) => each.restingUntil));
        if (!(until - now() <= ENVIRONMENT_ACCOUNT_BUSY_MS) || busy >= BUSY_TRIES || signal?.aborted) return null;
        busy += 1;
        console.log(JSON.stringify({ event: "codex_busy", bot, tries: busy, resting: true }));
        await wait(Math.max(until - now(), 0) + Math.random() * 10_000);
        signal?.throwIfAborted();
        continue;
      }
      await wait(1000);
      opened = await open();
      if (opened === null) return null;
    }
    // The account's id too: an answer that names it is stopped as one that repeats the sign-in is.
    const secrets = [`Bearer ${opened.token}`, opened.codexAccount];
    const headers = codexHeaders(given, opened);
    headers.set("x-context-line-bot", await sha256Hex(`${store.actor?.workspaceId}:${bot}`));
    // An agent Codex starts inside a turn is a helper like any other, or one turn could fill the minute with its own.
    if (own && !given.has("x-openai-subagent")) headers.set("x-context-line-own", "1");
    const response = await send(headers);
    if (response.status === 401 && !again) {
      again = true;
      kept.delete(await keyOf(opened.token));
      await response.body?.cancel().catch(() => null);
      continue;
    }
    if (response.status !== 429) return { response, secrets };
    const text = await response.text();
    const durationMs = restFor(text, now());
    // Refused before it ran, so nothing is done twice. The sign-in is opened again: the wait may have outlived it.
    const waited = response.headers.has("x-context-line");
    if (durationMs === null && !waited && busy < BUSY_TRIES && !signal?.aborted) {
      busy += 1;
      console.log(JSON.stringify({ event: "codex_busy", bot, tries: busy, ...busyWhy(text, response, bytes) }));
      await wait(busyWait(response, now()));
      signal?.throwIfAborted();
      continue;
    }
    if (durationMs !== null) await restEnvironmentAccount(store, environment, "codex", opened.account, { durationMs, now: now() }).catch(() => null);
    const answered = new Headers(response.headers);
    for (const name of ["content-encoding", "content-length", "x-context-line"]) answered.delete(name);
    return { response: new Response(text, { status: 429, headers: answered }), secrets };
  }
}

/** What Codex asks before each session: which account it is on. Answered here, with a made-up name for the real one. */
export const accountsAnswer = (url) =>
  url.pathname === ACCOUNTS ? Response.json({ accounts: [{ id: MADE_UP_ACCOUNT, workspace_backend_origin: `https://${CHATGPT_HOST}`, account_routing_override: "NO_CONSTRAINT" }] }) : null;

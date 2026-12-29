/**
 * A LOGIN ADDED TO A REQUEST ON ITS WAY OUT OF A PERSON'S OWN COMPUTER (SUPA-316,
 * docs/decisions/app-and-console/computer-logins.md; the wire is `machineProtocol.cjs` `machineOutSigningText`).
 *
 * A bot's run on a computer its person keeps for their bots holds no login. The computer's runner sends the run's
 * requests for the websites the assignment named to `/machines/out`, signed with the computer's key. This checks, opens
 * the login that same person saved, adds it, sends the request on and streams the answer back.
 *
 * WHO MAY SPEND ONE. The workspace object says whether this is a live run of this computer, started from the version
 * its person approved (`workspaceStore/loginRuns.js`), and the run's own grant must resolve to that person and that
 * bot. The vault opens only what that person saved, or the member whose environment the card names (`workspaceEnvironments.js`). While an answer streams, the object is asked without a break and the
 * answer cut within a second or two of the run's end, the computer's mark going or the person taking their yes back. A
 * cut says so: an event stream ends with an error event, and an answer of a known length comes up short of it.
 *
 * WHAT IS KEPT. Nothing that passes: no address, header, body or answer is written or logged. The log has ids, which
 * kind of login, how it ended and the website's status, and for a model's answer the model and how many tokens it took.
 * The address comes in a header named so that Cloudflare's own request logs leave it out.
 */

import { countedBody, tokenSplit } from "../../../../packages/shared/src/answerUsage.cjs";
import botEnvironment from "../../../../packages/shared/src/botEnvironment.cjs";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { actorFor } from "../context/identity.js";
import { createControlPlane, sha256Hex } from "../controlPlane.js";
import { allowedAddress, CLAUDE_HOST, OPENAI_HOST } from "../botRunner/computerLogins.js";
import { environmentSignInFacts, environmentSignInsOn } from "../botRunner/environmentSignIns.js";
import { flashCost, machineFlash, flashOperation, within } from "./machineFlash.js";
import { openNetworkSecrets } from "../botRunner/networkSecrets.js";
import { botOfClient, helperOfClient } from "../botRunner/runClient.js";
import { vaultFor } from "../botRunner/workspaceEnvironments.js";
import { botSpentHere, botsTotalHere, countBotSpend, flashSpendHere, spendMicroUsd } from "../botRunner/spend.js";
import { call } from "../machines/jobCalls.js";
import { resolveSession, SessionRefusal, storeForSession } from "../session.js";
import { MAX_LIVE_WAIT_MS } from "../workspaceStore/loginRuns.js";
import { claudeHeaders, withClaudeSignIn } from "./claudeSignIn.js";
import { accountsAnswer, CHATGPT_HOST, codexWayOut, withCodexSignIn } from "./codexSignIn.js";
import { GITHUB_HOSTS, githubLogin, githubRequest } from "./githubOut.js";
import { holds, spellingsOf, withoutLogins } from "./loginScan.js";

const { environmentRef } = botEnvironment;
const { modelOf } = botRunner;
/** A model as the log names it: only one on our list, whatever an answer calls itself. */
const listedModel = (name) => modelOf(name.replace(/-\d{4}(-?)\d{2}\1\d{2}$/, ""))?.id ?? "other";

export const LOGIN_OUT_PATH = "/machines/out";
const STATE = "x-context-out";
const ENDING = "x-context-ending";
const PIECES = "pieces";
const MAX_ADDRESS = 8192;
/** A sign-in's request is held, since it may be sent on a second one, at Anthropic's own ceiling; any other body is streamed through. */
const MAX_HELD_BYTES = 32 * 1024 * 1024;
/** While an answer is on its way, the object is asked whether the run may still have it, this long after the last answer. */
const LOOK_AGAIN_MS = 1000;
/** With nobody able to say for this long on top of the longest wait for an answer, the answer is cut all the same. */
const GIVE_UP_MS = 20_000;
/**
 * Before anything is sent on, a check that failed is made again after these waits. A bot's run asks for its logins all
 * along, and git never asks twice, so a workspace object too busy for a few seconds cost a run its repository or its
 * end (2026-12-26). They are longer than `restartRetry.js`'s, and only two, so as not to deepen the queue it is behind.
 */
const AGAIN_AFTER_MS = [1000, 3000];
/** A provider 400 can be a short-lived upstream refusal, so try it this many more times, waiting each time. */
const FLASH_REFUSED_AGAIN_MS = [200, 400, 800];
const MAX_UPSTREAM_DETAIL_BYTES = 4096;
const MAX_UPSTREAM_MESSAGE = 160;
/** The last of an event stream that was cut, in the shape Claude and OpenAI end one with an error. */
const CUT_EVENT = (() => {
  const message = "Context stopped this answer: this run may not use the login any more.";
  return new TextEncoder().encode(`\n\nevent: error\ndata: ${JSON.stringify({ type: "error", error: { type: "permission_error", message }, message })}\n\n`);
})();

const FLASH_CUT = new TextEncoder().encode('\n\nevent: error\ndata: {"type":"error","error":{"type":"api_error","message":"The answer or its charge could not be confirmed. Check OpenRouter usage before retrying."}}\n\n');
const unconfirmed = () => Response.json({
  error: "charge_unconfirmed",
  message: "The answer or its charge could not be confirmed. Check OpenRouter usage before retrying.",
}, { status: 502, headers: { [STATE]: "refused", "Cache-Control": "no-store" } });

const OVER = Symbol("over");
const STATUS = { unauthorized: 401, unknown_run: 403, not_allowed: 403, no_login: 409, over_limit: 409, login_in_answer: 502, unreachable: 502, busy: 503 };
const refused = (error) => Response.json({ error }, { status: STATUS[error], headers: { [STATE]: "refused", "Cache-Control": "no-store" } });

/**
 * A connection's own, the login's, or a proxy's: never sent on, whatever the runner passed. Nor a range: a login a website
 * repeats is only seen whole. Nor one that some websites take for another address or method than the one that was checked.
 */
const NOT_SENT = /^(authorization|x-api-key|cookie2?|host|content-length|connection|keep-alive|te|trailer|transfer-encoding|upgrade|expect|accept-encoding|range|if-range|forwarded|via|proxy-.*|cf-.*|x-forwarded-.*|x-real-ip|x-original-.*|x-rewrite-.*|x-envoy-.*|x-(http-)?method(-override)?|x-context-.*|x-out-.*)$/;
const NOT_RETURNED = /^(set-cookie2?|connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade|content-length|content-encoding|alt-svc|x-context-.*)$/;

function log(fields) {
  try {
    console.log(JSON.stringify({ event: "login_out", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}

/** A provider error message with links, credentials, references and quoted text removed, cut short. */
function safeUpstreamMessage(raw) {
  if (typeof raw !== "string" || raw.length === 0) return undefined;
  const cleaned = raw
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[email]")
    .replace(/\b(?:sk-or-|sk-ant-|sk-|Bearer\s+)[A-Za-z0-9._-]{4,}/gi, "[redacted]")
    .replace(/\bgen-[A-Za-z0-9_-]{6,120}\b/g, "[reference]")
    .replace(/\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+/g, "[path]")
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/gi, "[host]")
    .replace(/"[^"\r\n]{0,400}"/g, '"[redacted]"')
    .replace(/'[^'\r\n]{0,400}'/g, "'[redacted]'")
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, "[redacted]")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return undefined;
  return cleaned.length > MAX_UPSTREAM_MESSAGE ? `${cleaned.slice(0, MAX_UPSTREAM_MESSAGE - 3)}...` : cleaned;
}

/** Only the safe part of an upstream error answer: status is logged by the caller, these are its type, code and message. */
async function upstreamDetail(response) {
  let text = "";
  if (response.body !== null && response.body !== undefined) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    try {
      while (bytes < MAX_UPSTREAM_DETAIL_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        const left = MAX_UPSTREAM_DETAIL_BYTES - bytes;
        const part = value.byteLength > left ? value.subarray(0, left) : value;
        text += decoder.decode(part, { stream: true });
        bytes += part.byteLength;
        if (part.byteLength < value.byteLength) break;
      }
      text += decoder.decode();
    } catch {
      // An unreadable refusal body still leaves its status.
    }
    await reader.cancel().catch(() => {});
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Not JSON: never log the raw body.
  }
  if (parsed === null || typeof parsed !== "object") return {};
  const failure = parsed.error !== null && typeof parsed.error === "object" ? parsed.error : parsed;
  const token = (value) => (typeof value === "string" && /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(value) ? value : undefined);
  const fallback = typeof parsed.error === "string" ? parsed.error : null;
  const errorType = token(failure.type) ?? (fallback !== null && !/\s/.test(fallback) ? token(fallback) : undefined);
  const errorCode = token(failure.code);
  const message = safeUpstreamMessage(typeof failure.message === "string" ? failure.message : fallback);
  return { ...(errorType ? { errorType } : {}), ...(errorCode ? { errorCode } : {}), ...(message ? { message } : {}) };
}

/** A clean provider 400 for the runner, with no claim that an unconfirmed charge was zero. */
const providerRefused = (detail) => Response.json({
  error: "upstream_refused",
  ...detail,
  message: detail.message ? `The model provider refused the request: ${detail.message}` : "The model provider refused the request. Check OpenRouter usage before retrying.",
}, { status: 400, headers: { [STATE]: "refused", "Cache-Control": "no-store" } });

/** A refusal already read for its safe detail, when no retry can be sent. */
const alreadyRefused = (detail) => new Response(JSON.stringify({
  error: { ...(detail.errorType ? { type: detail.errorType } : {}), ...(detail.errorCode ? { code: detail.errorCode } : {}), ...(detail.message ? { message: detail.message } : {}) },
}), { status: 400, headers: { "content-type": "application/json" } });

/** `check`'s answer, made again when it threw; `check` is told how many times it did. */
async function again(check, waits, signal) {
  for (let failed = 0; ; failed += 1) {
    try {
      return await check(failed);
    } catch (error) {
      if (failed >= waits.length || signal?.aborted) throw error;
      await new Promise((resolve) => setTimeout(resolve, waits[failed]));
    }
  }
}

/** What the runner says of the request, or null when any of it is missing or malformed. */
function askOf(request) {
  const header = (name) => request.headers.get(name) ?? "";
  const grant = /^Bearer (cmg_[0-9a-f]{64})$/.exec(header("Authorization"))?.[1];
  const runGrant = header("x-context-run-token");
  const packed = header("x-context-out-token");
  const at = /^[0-9]{13}$/.test(header("x-context-at")) ? Number(header("x-context-at")) : null;
  if (grant === undefined || at === null || !/^[!-~]{16,512}$/.test(runGrant) || packed === "" || packed.length > MAX_ADDRESS || !/^[A-Za-z0-9_-]+$/.test(packed)) return null;
  let address;
  try {
    address = atob(packed.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return null;
  }
  // A URL is plain ASCII once written out; nothing else is one.
  if (!/^https:\/\/[!-~]+$/.test(address)) return null;
  return { grant, runGrant, address, at, runId: header("x-context-run"), nonce: header("x-context-nonce"), signature: header("x-context-signature"), method: request.method };
}

/** The coding tool's own headers, as the runner passed them. */
function toolHeaders(request) {
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    const own = name.startsWith("x-out-") ? name.slice("x-out-".length) : "";
    if (own !== "" && !NOT_SENT.test(own)) headers.set(own, value);
  }
  return headers;
}

/** The run's person, from the run's own grant: its session and store, or null when it is not `run`'s any more. */
async function personOf(run, runGrant, workspaceId, env, { controlPlane, resolve, openStore }) {
  let session;
  try {
    session = await resolve(runGrant, null, controlPlane);
  } catch (error) {
    if (error instanceof SessionRefusal) return null;
    throw error;
  }
  const bot = botOfClient(session.actorClientId) ?? helperOfClient(session.actorClientId);
  if (session.workspaceId !== workspaceId || session.actorUserId !== run.ownerId || bot !== run.bot) return null;
  const store = await openStore(session, env, controlPlane);
  store.actor = actorFor(session);
  return { session, store };
}

/** One request with its login: `{response, secrets, kind}`, null when none could be used, or `OVER` for a key at the bots' total. */
async function sent({ spend, env, url, run, store, headers, body, request, signal, fetcher, renew, out, now, codexWait }) {
  if (run.flash && url.hostname === CLAUDE_HOST) {
    if (!spend) return OVER;
    return machineFlash({ store, run, env, url, body, signal, fetcher });
  }
  // Another member's environment opens what that member saved for it, for the run the object just said may have it.
  const { name: environment } = environmentRef(run.environment);
  const vault = vaultFor(store, run.payer);
  const send = (base) => async (header, value) => {
    const all = new Headers(base);
    all.set("accept-encoding", "identity");
    all.set(header, value);
    return await fetcher(url.href, { method: request.method, headers: all, redirect: "manual", signal, ...(body === null ? {} : { body, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) }) });
  };
  if (url.hostname === CLAUDE_HOST) {
    const signIns = environmentSignInsOn(env) ? (await environmentSignInFacts(vault, environment, { now: now() })).find((each) => each.harness === "claude-code") : null;
    // Someone signed in with a plan is never moved to a key that costs money because the plan rests.
    if (signIns?.connected) {
      const answer = await withClaudeSignIn(vault, environment, { bot: run.bot, now, send: send(claudeHeaders(headers, { signIn: true })) });
      return answer === null ? null : { ...answer, kind: "claude" };
    }
  }
  if (url.hostname === CHATGPT_HOST) {
    if (!environmentSignInsOn(env)) return null;
    const known = accountsAnswer(url);
    if (known !== null) return { response: known, secrets: [], kind: "codex" };
    if (out === null) return null;
    const answer = await withCodexSignIn(vault, environment, { env, bot: run.bot, own: run.own === true, now, given: headers, bytes: body?.byteLength, fetcher: renew, signal, wait: codexWait, send: async (all) => await out(url.href, { method: request.method, headers: all, redirect: "manual", signal, ...(body === null ? {} : { body }) }) });
    return answer === null ? null : { ...answer, kind: "codex" };
  }
  if (GITHUB_HOSTS.includes(url.hostname)) {
    if (githubRequest(url, request.method, run.repos) === "stranger") return { response: await send(headers)("accept", headers.get("accept") ?? "*/*"), secrets: [], kind: "github_public" };
    const login = await githubLogin(env, { workspaceId: store.actor.workspaceId, repos: run.repos, host: url.hostname, fetcher: renew, now });
    if (login === null) return null;
    const response = await send(headers)(login.header, login.value);
    // One GitHub no longer takes is not used again; the tool asks again by itself.
    if (response.status === 401) login.forget();
    return { response, secrets: [login.value], kind: "github" };
  }
  const [secret] = await openNetworkSecrets(vault, environment, { host: url.hostname });
  if (secret === undefined) return null;
  // A key's answers are paid for one by one, so all the bots' total holds it; a sign-in's never are.
  if (spend !== null && (await spend.totalSpent())) return OVER;
  const base = url.hostname === CLAUDE_HOST ? claudeHeaders(headers, { signIn: false }) : headers;
  return { response: await send(base)(secret.header, secret.value), secrets: [secret.value], kind: url.hostname === CLAUDE_HOST ? "claude_key" : url.hostname === OPENAI_HOST ? "openai_key" : "website" };
}

/** Whether the bot is over its card's limit for today; the count itself, and its projects', once an answer says what it used. */
export const spendHere = (env, workspaceId, { owner, bot, use }, record = countBotSpend) => ({
  over: async () => (await botSpentHere(env, workspaceId, { owner, bot })).over === true,
  totalSpent: async () => (await botsTotalHere(env, workspaceId, { owner, bot }))?.leftUsd <= 0,
  add: async (model, usage, key, paid, reported) => await record(env, workspaceId, { owner, bot, usd: reported ?? spendMicroUsd(model, usage) / 1e6, key, use: { ...use, ...tokenSplit(usage), ...(paid ? { paid } : {}) } }),
});

/** `/machines/out`, any method. */
export async function handleLoginOut(request, env, deps = {}) {
  const { fetcher = (...args) => fetch(...args), resolve = resolveSession, codexOut = codexWayOut(env), openStore = storeForSession, callWorkspace = call, spendOf = spendHere, now = Date.now } = deps;
  const { lookAgainMs = LOOK_AGAIN_MS, liveWaitMs = MAX_LIVE_WAIT_MS, giveUpMs = GIVE_UP_MS, againAfterMs = AGAIN_AFTER_MS, flashRefusedAgainMs = FLASH_REFUSED_AGAIN_MS, codexWait } = deps;
  const sure = (check) => again((failed) => within(() => check(failed), giveUpMs), againAfterMs, request.signal);
  const ask = askOf(request);
  if (ask === null) return refused("unauthorized");
  const controlPlane = deps.controlPlane ?? createControlPlane(env);
  let where = {};
  try {
    const machine = await sure(() => controlPlane.texMachineResolve(ask.grant));
    if (machine === null) return refused("unauthorized");
    const { machineId, workspaceId } = machine;
    const { grant: _grant, runGrant, ...signed } = ask;
    const grantHash = await sha256Hex(runGrant);
    const answered = await sure(async (failed) => {
      const answer = await callWorkspace(env, workspaceId, "ws.machine.logins", { act: "use", machineId, ...signed, grantHash });
      // The object takes a request once. One it took before its answer was lost reads as unauthorized now; it is busy.
      return failed > 0 && answer?.code === "unauthorized" ? null : answer;
    });
    where = { workspaceId, machineId };
    if (answered?.ok !== true) {
      const code = ["unauthorized", "unknown_run"].includes(answered?.code) ? answered.code : "busy";
      log({ ...where, outcome: code });
      return refused(code);
    }
    const { run } = answered;
    where = { ...where, runId: ask.runId, bot: run.bot, part: run.use?.part, projects: run.use?.projects.length };
    const url = allowedAddress(ask.address, ask.method, run.hosts, run.repos);
    if (url === null) {
      log({ ...where, outcome: "not_allowed" });
      return refused("not_allowed");
    }
    const person = await sure(() => personOf(run, runGrant, workspaceId, env, { controlPlane, resolve, openStore }));
    if (person === null) {
      log({ ...where, outcome: "unknown_run" });
      return refused("unknown_run");
    }
    // A model's use is held to the bot's own limit for the day, whoever pays, as in the cloud.
    const model = [CLAUDE_HOST, OPENAI_HOST, CHATGPT_HOST].includes(url.hostname);
    const flash = run.flash && url.hostname === CLAUDE_HOST;
    const ledger = flash && url.pathname === "/v1/messages" ? (deps.flashSpendOf ?? flashSpendHere)(env, workspaceId, run, { runId: ask.runId, nonce: ask.nonce }) : null;
    const spend = flash ? (ledger ?? {}) : model ? spendOf(env, workspaceId, run) : null;
    if (!flash && spend !== null && (await sure(() => spend.over()))) return refused("over_limit");
    return await passOn({ request, env, ask, url, run, person, spend, ledger, where, callWorkspace, fetcher, codexOut, codexWait, now, times: { lookAgainMs, liveWaitMs, giveUpMs, flashRefusedAgainMs } });
  } catch {
    // What went wrong could quote the request or a login.
    log({ ...where, outcome: "failed" });
    return refused("busy");
  }
}

/** Watches the run while its request is out: `signal` ends the request once the run may not have the answer any more. */
function watching({ env, where, run, callWorkspace, now, lookAgainMs, liveWaitMs, giveUpMs, request }) {
  const controller = new AbortController();
  let over = false;
  let next = null;
  let silence = null;
  const stop = () => {
    over = true;
    for (const timer of [next, silence, end]) clearTimeout(timer);
    request.signal?.removeEventListener("abort", cut);
  };
  const cut = () => {
    stop();
    controller.abort();
  };
  const heard = () => {
    clearTimeout(silence);
    silence = setTimeout(cut, liveWaitMs + giveUpMs);
  };
  // The object holds each question until the answer is no (`loginRuns.js` `live`), so there is always one open.
  const look = async () => {
    const answer = await callWorkspace(env, where.workspaceId, "ws.machine.logins", { act: "live", machineId: where.machineId, runId: where.runId, waitMs: liveWaitMs }).catch(() => null);
    if (over) return;
    if (answer?.ok === false) return cut();
    if (answer?.ok === true) heard();
    next = setTimeout(() => void look(), lookAgainMs);
  };
  const end = setTimeout(cut, Math.max(0, run.deadline - now()));
  heard();
  next = setTimeout(() => void look(), lookAgainMs);
  if (request.signal?.aborted) cut();
  else request.signal?.addEventListener("abort", cut, { once: true });
  return { signal: controller.signal, stop, cut };
}

/**
 * `body` under the length the website gave it, so that one cut short comes up short for whoever reads it. As a stream of
 * no known length, a cut one can look whole by the time it reaches the runner.
 */
function ofLength(body, length) {
  const fixed = new FixedLengthStream(length);
  void body.pipeTo(fixed.writable).catch(() => null);
  return fixed.readable;
}

/**
 * `body` in pieces, each after its length in four bytes, and a length of nothing once it ended by itself: for an answer
 * whose website gave no length. The runner (`forwarder/pieces.rs`) takes one without that end for the cut one it is.
 */
function inPieces(body) {
  const reader = body.getReader();
  return new ReadableStream({
    async pull(controller) {
      for (;;) {
        const { done, value } = await reader.read();
        if (!done && value.length === 0) continue;
        const piece = new Uint8Array(4 + (done ? 0 : value.length));
        if (!done) {
          new DataView(piece.buffer).setUint32(0, value.length);
          piece.set(value, 4);
        }
        controller.enqueue(piece);
        return done ? controller.close() : undefined;
      }
    },
    cancel: async (why) => await reader.cancel(why),
  });
}

/** The request's body: none, a sign-in's whole within the ceiling, or the stream as it is; false when it is too long. */
async function bodyOf(request, url) {
  if (request.body === null || request.method === "GET" || request.method === "HEAD") return null;
  if (![CLAUDE_HOST, CHATGPT_HOST].includes(url.hostname)) return request.body;
  if (Number(request.headers.get("content-length")) > MAX_HELD_BYTES) return false;
  const bytes = await request.arrayBuffer();
  return bytes.byteLength > MAX_HELD_BYTES ? false : bytes;
}

async function passOn({ request, env, ask, url, run, person, spend, ledger, where, callWorkspace, fetcher, codexOut, codexWait, now, times }) {
  const body = await bodyOf(request, url);
  if (body === false) return refused("not_allowed");
  const watch = watching({ env, where, run, callWorkspace, now, ...times, request });
  const operation = ledger ? flashOperation({
    ledger, now, deadline: run.deadline, signal: watch.signal, timeout: times.giveUpMs,
    live: async () => (await callWorkspace(env, where.workspaceId, "ws.machine.logins", { act: "live", machineId: where.machineId, runId: where.runId, waitMs: 0 }))?.ok === true,
  }) : null;
  let answer;
  let reached = false;
  const noted = (send) => send && ((...args) => ((reached = true), send(...args)));
  const waits = times.flashRefusedAgainMs ?? FLASH_REFUSED_AGAIN_MS;
  const sendWithRetry = async (...args) => {
    for (let failed = 0; ; failed += 1) {
      const response = await noted(fetcher)(...args);
      // A generation reference means the provider may have begun a paid answer: never send it twice.
      const referenced = (response.headers?.get?.("x-generation-id") ?? "") !== "";
      if (response.status !== 400 || referenced || failed >= waits.length) return response;
      const detail = await upstreamDetail(response);
      log({ ...where, kind: "openrouter", outcome: "upstream_retry", status: response.status, attempt: failed + 1, ...detail });
      if (watch.signal.aborted) return alreadyRefused(detail);
      await new Promise((resolve) => setTimeout(resolve, waits[failed]));
      if (watch.signal.aborted) return alreadyRefused(detail);
      if (operation) {
        try {
          await operation.allowed();
        } catch {
          return alreadyRefused(detail);
        }
      }
    }
  };
  const upstream = operation ? (...args) => operation.dispatch(() => sendWithRetry(...args), OVER) : noted(fetcher);
  try {
    answer = await sent({ spend, env, url, run, store: person.store, headers: toolHeaders(request), body, request, signal: watch.signal, now, codexWait, fetcher: upstream, renew: fetcher, out: noted(codexOut) });
  } catch (error) {
    watch.stop();
    if (operation && (error?.code === "charge_unconfirmed" || reached)) {
      log({ ...where, outcome: "charge_unconfirmed" });
      return unconfirmed();
    }
    if (operation && error?.code === "admission_failed") {
      log({ ...where, outcome: "flash_admission_unconfirmed" });
      return refused("no_login");
    }
    log({ ...where, outcome: reached ? "unreachable" : "vault_unread" });
    return refused(reached ? "unreachable" : "busy");
  }
  if (answer === OVER || answer?.response === OVER) {
    watch.stop();
    return refused("over_limit");
  }
  if (answer === null) {
    watch.stop();
    log({ ...where, outcome: "no_login" });
    return refused("no_login");
  }
  const { response, secrets, kind } = answer;
  if (operation && reached && !response.ok) {
    if (response.status === 400) {
      const detail = await upstreamDetail(response);
      if (detail.message && holds(detail.message, spellingsOf(secrets))) detail.message = "[redacted]";
      log({ ...where, kind, outcome: "upstream_refused", status: response.status, ...detail });
      watch.cut();
      void response.body?.cancel().catch(() => {});
      // A provider 400 ends this call cleanly; any unconfirmed charge stays in the ledger for reconciliation.
      return providerRefused(detail);
    }
    log({ ...where, kind, outcome: "upstream_refused", status: response.status });
    watch.cut();
    void response.body?.cancel().catch(() => {});
    return unconfirmed();
  }
  const spellings = spellingsOf(secrets);
  const headers = new Headers({ "Cache-Control": "no-store" });
  let leaked = holds(response.statusText ?? "", spellings);
  for (const [name, value] of response.headers) {
    if (holds(`${name}: ${value}`, spellings)) leaked = true;
    if (!NOT_RETURNED.test(name)) headers.set(name, value);
  }
  // `fetch` has undone gzip and brotli by here. Anything else can't be read, so it can't be looked through.
  const packing = (response.headers.get("content-encoding") ?? "identity").toLowerCase();
  if (leaked || !["identity", "gzip", "br", ""].includes(packing)) {
    watch.cut();
    await operation?.uncertain();
    log({ ...where, kind, outcome: leaked ? "login_in_answer" : "unreadable", status: response.status });
    return refused(leaked ? "login_in_answer" : "unreachable");
  }
  headers.set(STATE, "used");
  log({ ...where, kind, outcome: "used", status: response.status });
  const flashAnswer = kind === "openrouter" && response.ok && url.pathname === "/v1/messages";
  if (response.body === null) {
    watch.stop();
    if (flashAnswer) {
      await operation.uncertain();
      log({ ...where, kind, outcome: "uncounted" });
      return unconfirmed();
    }
    return new Response(null, { status: response.status, headers });
  }
  const events = /^text\/event-stream\b/i.test(response.headers.get("content-type") ?? "");
  const counted = spend === null || !response.ok ? response.body : countedBody(response.body, async (name, usage, more) => {
    const tokens = tokenSplit(usage);
    // An answer cut before its count was read is not one that used nothing.
    const outcome = Object.values(tokens).some((n) => n > 0) ? "counted" : "uncounted";
    const charge = kind === "openrouter" && url.pathname === "/v1/messages" ? flashCost(tokens, more, name) : null;
    if (kind === "openrouter" && !charge) return; // A token-count response is not a model answer.
    // Even a priced message_start can describe only a prefix. Keep the card
    // blocked for reconciliation until a terminal receipt confirms the charge.
    if (charge && (more.incomplete || (!charge.billed && (!tokens.output || !(tokens.fresh + tokens.cacheRead + tokens.cacheWrite))))) {
      log({ ...where, kind, outcome: "uncounted", modelCheck: charge.modelCheck });
      await operation.uncertain();
      throw new Error("OpenRouter usage unavailable");
    }
    if (charge) name = charge.modelCheck === "confirmed" ? "deepseek-flash" : "other";
    if (name !== null) log({ ...where, kind, outcome, model: listedModel(name), ...(charge ?? {}), ...(outcome === "counted" ? tokens : {}) });
    if (name === null) return;
    if (!charge) {
      try { await spend.add(name, usage, `${ask.runId}:${ask.nonce}`, kind.endsWith("_key")); }
      catch { log({ ...where, outcome: "spend_unwritten" }); }
      return;
    }
    try {
      await operation.settle(charge.usd, tokens);
    } catch (error) {
      log({ ...where, kind, outcome: "spend_unwritten" });
      throw error;
    }
    await operation.allowed();
  }, { requireStop: flashAnswer && events, wholeJSON: flashAnswer && !events });
  let complete = false;
  const passed = withoutLogins(counted, spellings, {
    ...(events ? { last: flashAnswer ? FLASH_CUT : CUT_EVENT } : {}),
    done: (how) => {
      complete = how === "whole";
      if (complete) watch.stop();
      else watch.cut();
      if (how === "login" || how === "cut") log({ ...where, kind, outcome: how === "login" ? "login_in_answer" : "cut" });
    },
  });
  // A fixed-length client can finish before reading EOF. Withhold JSON
  // until both the scanner and the accounting callback have finished.
  if (flashAnswer && !events) {
    const reader = passed.getReader();
    const chunks = [];
    let bytes = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 1024 * 1024) throw new Error("Oversize Flash response");
        chunks.push(part.value);
      }
      if (!complete) return unconfirmed();
      await operation.allowed();
      return new Response(new Blob(chunks), { status: response.status, headers });
    } catch {
      watch.cut();
      void reader.cancel().catch(() => {});
      return unconfirmed();
    }
  }
  // The length of an answer that came packed is not the length of what is passed on.
  const length = response.headers.has("content-encoding") ? "" : (response.headers.get("content-length") ?? "");
  const known = !events && /^[0-9]{1,15}$/.test(length) && typeof FixedLengthStream === "function";
  if (known) return new Response(ofLength(passed, Number(length)), { status: response.status, headers });
  // Only a runner that asks for pieces can read them.
  if (events || request.headers.get(ENDING) !== PIECES) return new Response(passed, { status: response.status, headers });
  headers.set(ENDING, PIECES);
  return new Response(inPieces(passed), { status: response.status, headers });
}

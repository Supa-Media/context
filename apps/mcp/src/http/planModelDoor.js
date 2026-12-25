/**
 * A PERSON'S OWN PLAN, FOR A TURN TEX RUNS, WITH THE SIGN-IN KEPT HERE (SUPA-367,
 * `docs/decisions/app-and-console/bot-door.md`; the wire is `texContract/planModel.cjs`).
 *
 * Claude Code runs in Tex's cloud box with no sign-in. Each model request it makes reaches this door through Tex's
 * Worker; the gateway opens the Claude sign-in saved for the person's bot environment (`environmentSignIns.js`), adds it,
 * sends the request to Anthropic and streams the answer back. Tex's Worker, its box and the model never hold it.
 *
 * WHO MAY SPEND IT. The person whose texting grant the call carries, on the environment their own `tex/about.md` names;
 * or a bot's own run grant, on the environment its own card names. A sign-in is opened only when that same person saved
 * it (`entriesOf` matches `createdBy`), so a card, a note or an environment written by anybody else opens nothing of
 * theirs. Only in the person's own personal workspace for now: `mayUseWorkspace` is the one line that says so.
 *
 * WHAT IT ANSWERS. An environment that isn't there, isn't theirs or can't be used here all answer the one
 * "no environment". The token goes into one outgoing header and nowhere else: a refusal's body is scrubbed of it, a failed
 * request answers a fixed phrase, and the log carries ids, a slot name and a status.
 */

import {
  PLAN_FORWARDED_HEADERS,
  PLAN_HARNESS_HEADER,
  PLAN_HARNESSES,
  PLAN_HEADER,
  PLAN_MODEL_API_PATHS,
  PLAN_SIGN_IN_BETA,
} from "../../../../packages/shared/src/texContract/planModel.cjs";
import { environmentOf } from "../botRunner/environment.js";
import { environmentSignInFacts, environmentSignInsOn, openEnvironmentClaude, restEnvironmentAccount } from "../botRunner/environmentSignIns.js";
import { botSpendOf } from "../botRunner/spend.js";
import { botOfRun, inOwnPersonalWorkspace, personPlace, readNoteText, texBotCard } from "../botRunner/texBotCard.js";
import { flagOn } from "../flags.js";
import { noteProperties } from "../lists/properties.js";
import { TEXTS_CLIENT_ID } from "../machines/reach.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { readNoteForGateway } from "../tools/dispatch.js";
import { countedBody } from "./planUsage.js";

const API = "https://api.anthropic.com";
const PERSON_NOTE = "tex/about.md";
/** Anthropic's own ceiling on a Messages request. */
const MAX_BODY_BYTES = 32 * 1024 * 1024;
/** A provider's refusal is a short JSON error; more than this of one is not passed on. */
const MAX_REFUSAL_CHARS = 16 * 1024;
/** Sign-ins tried for one request. */
const MAX_TRIES = 5;
const HEADER_VALUE = /^[\x20-\x7e]{1,1000}$/;
const MIN_REST_MS = 60_000;
const MAX_REST_MS = 8 * 24 * 60 * 60 * 1000;

const none = (why) => Response.json({ error: "no_plan", why }, { status: 409, headers: { [PLAN_HEADER]: "none", "Cache-Control": "no-store" } });
const badRequest = () => Response.json({ error: "invalid_request" }, { status: 400 });

function log(fields) {
  try {
    console.log(JSON.stringify({ event: "plan_model", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}

/** Whether an environment in this session's workspace may be spent through this door: the one place that decides it. */
const mayUseWorkspace = (session) => inOwnPersonalWorkspace(session);

/** Whether `session` may ask at all: the person's own texting grant, or a bot's own run, with write scope. */
function mayAsk(session) {
  const texting = session?.actorClientId === TEXTS_CLIENT_ID && !session.texChatId && !session.helper;
  return (texting || botOfRun(session) !== null) && hasScope(session, SCOPE_WRITE);
}

/** The environment this session's plan is in: `{environment, bot}` or `{why}`. */
async function environmentFor(store, session, { readNote, findCard }) {
  if (!mayUseWorkspace(session)) return { why: "no environment" };
  const bot = botOfRun(session);
  let card;
  if (bot !== null) {
    ({ card } = await texBotCard(store, session, bot, { on: flagOn(session, "bots.on-tex"), readNote, ...(findCard ? { findCard } : {}) }));
  } else {
    const place = await personPlace(store, session);
    const about = place === null ? null : await readNoteText(store, session, PERSON_NOTE, readNote);
    card = about === null ? undefined : { ...place, props: { ...noteProperties(about.text) } };
  }
  if (card === undefined) return { why: "no environment" };
  const picked = await environmentOf(card, { store, session, readNote });
  if (picked.skip) return { why: picked.skip === "bad environment" ? "bad environment" : "no environment" };
  return picked.environment === null ? { why: "no environment" } : { environment: picked.environment.name, bot: bot ?? "tex" };
}

/** The request's own headers that go on, or null when one of them is not a plain header value. */
function forwardedHeaders(request) {
  const headers = { "content-type": "application/json", "anthropic-version": "2023-06-01" };
  for (const name of PLAN_FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value === null) continue;
    if (!HEADER_VALUE.test(value)) return null;
    headers[name] = value;
  }
  return headers;
}

const asksWithSignIn = (headers) => (headers["anthropic-beta"] ?? "").split(",").some((each) => each.trim() === PLAN_SIGN_IN_BETA);

/** How long a plan at its limit rests, as Anthropic's own headers say, or null when they don't say the plan is at one. */
function restFor(response, now) {
  if (response.headers.get("anthropic-ratelimit-unified-status") !== "rejected") return null;
  const reset = Number(response.headers.get("anthropic-ratelimit-unified-reset")) * 1000;
  return Number.isFinite(reset) && reset > now ? Math.min(Math.max(reset - now, MIN_REST_MS), MAX_REST_MS) : undefined;
}

/** What goes back of a provider's answer: its status, its body and the two headers a caller acts on. */
function answerHeaders(response, state) {
  const headers = new Headers({ [PLAN_HEADER]: state, "Cache-Control": "no-store" });
  for (const name of ["content-type", "retry-after"]) {
    const value = response.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

/** A refusal passed on, its words scrubbed of the sign-in it was asked with. */
async function refusalOf(response, token) {
  const said = (await response.text().catch(() => "")).replaceAll(token, "[removed]").slice(0, MAX_REFUSAL_CHARS);
  // A redirect is followed nowhere and means nothing to the caller.
  const status = response.status >= 400 ? response.status : 502;
  return new Response(said, { status, headers: answerHeaders(response, "refused") });
}

const unreachable = () => Response.json({ error: "plan_unreachable" }, { status: 502, headers: { [PLAN_HEADER]: "refused", "Cache-Control": "no-store" } });

/** The body, or null when it is empty or over the ceiling. */
async function bodyOf(request) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  const bytes = await request.arrayBuffer();
  return bytes.byteLength === 0 || bytes.byteLength > MAX_BODY_BYTES ? null : bytes;
}

/**
 * One request on `session`'s plan. `texMcpDoor.js` resolved the token first; `openStore` opens the session's store, asked
 * only once everything the request itself shows allows it, and answers a `Response` when it can't.
 */
export async function servePlanModel(request, { session, env, staging = false, openStore, fetcher = (...args) => fetch(...args), readNote = readNoteForGateway, findCard, spendOf = botSpendOf, now = Date.now } = {}) {
  if (!mayAsk(session)) return Response.json({ error: "forbidden" }, { status: 403 });
  if (staging || !flagOn(session, "bots.engine-choice") || !environmentSignInsOn(env)) return none("off");
  const path = new URL(request.url).searchParams.get("path");
  const headers = forwardedHeaders(request);
  if (!PLAN_MODEL_API_PATHS.includes(path) || !PLAN_HARNESSES.includes(request.headers.get(PLAN_HARNESS_HEADER)) || headers === null) return badRequest();
  if (!asksWithSignIn(headers)) return none("not a sign-in request");
  const body = await bodyOf(request);
  if (body === null) return badRequest();
  const store = await openStore();
  if (store instanceof Response) return store;

  const where = { workspaceId: session.workspaceId, grantId: session.grantId ?? null };
  let found;
  try {
    found = await environmentFor(store, session, { readNote, findCard });
  } catch {
    log({ ...where, outcome: "unread" });
    return Response.json({ error: "busy" }, { status: 503 });
  }
  if (found.why) return none(found.why);
  const { environment, bot } = found;
  // A bot's own run is held to its card's limit whoever's plan pays, at list price, as the box counts it.
  const spend = botOfRun(session) === null ? null : spendOf(store, session);
  if (spend !== null) {
    let over;
    try {
      ({ over } = await spend.check());
    } catch {
      log({ ...where, bot, outcome: "spend_unread" });
      return Response.json({ error: "busy" }, { status: 503 });
    }
    if (over) return none("bot limit");
  }

  // The answer is on its way by the time its cost is known, so a count that can't be written is said in the log.
  const counts = async (model, usage) => {
    if (model !== null) await spend.add(model, usage).catch(() => log({ ...where, bot, outcome: "spend_unwritten" }));
  };
  const tried = [];
  let refused = null;
  while (tried.length < MAX_TRIES) {
    let opened;
    try {
      opened = await openEnvironmentClaude(store, environment, { bot, excludeAccounts: tried, now: now() });
    } catch {
      log({ ...where, bot, outcome: "vault_unread" });
      return refused ?? Response.json({ error: "busy" }, { status: 503 });
    }
    if (opened === null) break;
    tried.push(opened.account);
    let response;
    try {
      response = await fetcher(`${API}${path}?beta=true`, { method: "POST", headers: { ...headers, Authorization: `Bearer ${opened.token}` }, body, redirect: "manual", signal: request.signal });
    } catch {
      // It may have run, so it is never sent again on another sign-in. What went wrong could quote the request.
      log({ ...where, bot, account: opened.account, outcome: "unreachable" });
      return unreachable();
    }
    log({ ...where, bot, account: opened.account, outcome: response.ok ? "used" : "refused", status: response.status });
    if (response.ok) return new Response(spend === null || response.body === null ? response.body : countedBody(response.body, counts), { status: response.status, headers: answerHeaders(response, "used") });
    refused = await refusalOf(response, opened.token);
    // Another of their sign-ins is tried only where this one, not the request, is what was refused.
    if (![401, 403, 429].includes(response.status)) return refused;
    const durationMs = response.status === 429 ? restFor(response, now()) : null;
    if (durationMs !== null) await restEnvironmentAccount(store, environment, "claude-code", opened.account, { now: now(), ...(durationMs === undefined ? {} : { durationMs }) }).catch(() => null);
  }
  if (refused !== null) return refused;
  const facts = await environmentSignInFacts(store, environment, { now: now() }).catch(() => []);
  return none(facts.find((each) => each.harness === "claude-code")?.resting === true ? "resting" : "no sign-in");
}

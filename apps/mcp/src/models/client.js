/**
 * CONTEXT'S OWN MODEL CLIENT: one forced or plain answer from a Claude model,
 * through this deployment's Cloudflare AI Gateway.
 *
 * The gateway's own small model calls (the sharing judge, `privacy/judge.js`,
 * and meeting summaries, `meetings/summarize.js`) go through here, so the
 * gateway never imports Tex's model code (docs/decisions/texting-assistant/
 * tex-service.md). Tex keeps its own road (Tex's AI gateway) for its turns, with their layered caching, context editing
 * and thinking; this one makes a single round with no history to cache.
 *
 * It pays the way every call on our bill does (decided by the owner,
 * 2026-10-08, 2026-11-13 and 2026-11-26): the keys the gateway holds by alias
 * (`packages/shared/src/models/aiKeys.cjs`), then the plan's credit key, then
 * Unified Billing, each skipped while the shared rest says its credit is spent
 * (`packages/shared/src/models/creditRest.cjs`, the same record Tex reads).
 *
 * The rules that keep customer content out of places it does not belong are
 * the same as Tex's:
 *
 * - **No log copy.** Every call says `cf-aig-collect-log: false`.
 * - **Errors are phrases.** Nothing from an error body reaches an error, a log
 *   line or the caller; the one thing read from it is whether it says the
 *   credit is spent, reduced to a boolean.
 * - **The address is configured, never a caller's.** It is built from two ids
 *   checked against a strict shape.
 *
 * A Haiku call is fitted under the price cliff before it is sent
 * (`packages/shared/src/models/promptBudget.cjs`), and every model is told
 * the day, as all of ours are.
 *
 * Self-hosting: with none of the gateway configured, `modelConfig` is `null`
 * and the callers do without (the judge does not judge; a summary is
 * unavailable).
 */

import { wallClock } from "../../../../packages/shared/src/routines.cjs";
import { keyAliasesOf } from "../../../../packages/shared/src/models/aiKeys.cjs";
import { fitHaikuBody } from "../../../../packages/shared/src/models/promptBudget.cjs";
import { noteCreditPaid, noteCreditSpent, payerSkipped, CREDIT_REST_MS } from "../../../../packages/shared/src/models/creditRest.cjs";
import { creditStoreOf } from "./creditRest.js";

/** The model the gateway's own calls use unless a setup names another. */
export const DEFAULT_MODEL = "anthropic/claude-haiku-5-5";

const ANTHROPIC_VERSION = "2023-06-01";

/** The models' own output ceiling; a caller may ask for less. */
export const MAX_OUTPUT_TOKENS = 128_000;

/** The beta header a body asking for context editing goes with (Tex's road names the same, `aiGateway.js`). */
const CONTEXT_BETA = "context-management-2025-06-27";

/** How hard a model thinks (`output_config.effort`). */
export const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

const ROUND_TIMEOUT_MS = 60_000;
const RESPONSE_BYTE_CAP = 2_000_000;

/** The key itself was refused: the next payer is tried. */
const RETRY_WITHOUT_KEY = new Set([401, 403]);
/** The provider was busy: the same call once more after a short wait. */
const RETRY_BUSY = new Set([429, 503, 529]);
const RETRY_WAIT_MS = 750;

const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const GATEWAY_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const GATEWAY_MODEL = /^anthropic\/claude-[a-z0-9.-]{1,64}$/;

/** The longest a refusal's own "regain access on <date>" may rest a key. */
const MAX_REGAIN_MS = 35 * 24 * 60 * 60_000;

/** A model failure, named by a short phrase for an operator, never by provider text. */
export class ModelError extends Error {
  constructor(reason, status = null) {
    super(`model provider: ${reason}`);
    this.name = "ModelError";
    this.reason = reason;
    this.status = status;
  }
}

/** Whether `model` is one this road can call (`anthropic/claude-…`). */
export function isGatewayModel(model) {
  return typeof model === "string" && GATEWAY_MODEL.test(model);
}

/**
 * This deployment's gateway, or `null` when it has none: the account, the
 * gateway and its token are all required; the plan's credit key is optional.
 * Tex's `aiGatewayConfig` gives the same shape, so a Tex step that runs the
 * judge passes its own.
 */
export function modelConfig(env) {
  const accountId = env?.AI_GATEWAY_ACCOUNT_ID;
  const gatewayId = env?.AI_GATEWAY_ID;
  const token = env?.AI_GATEWAY_TOKEN;
  if (typeof accountId !== "string" || !ACCOUNT_ID.test(accountId)) return null;
  if (typeof gatewayId !== "string" || !GATEWAY_ID.test(gatewayId)) return null;
  if (typeof token !== "string" || token.length < 20 || token.length > 512) return null;
  const creditKey = env?.ANTHROPIC_CREDIT_KEY;
  return {
    gatewayId,
    url: `https://gateway.ai.cloudflare.com/v1/${accountId}/${gatewayId}/anthropic/v1/messages`,
    base: `https://gateway.ai.cloudflare.com/v1/${accountId}/${gatewayId}`,
    token,
    creditKey: typeof creditKey === "string" && creditKey.length >= 20 && creditKey.length <= 512 ? creditKey : null,
    keyAliases: keyAliasesOf(env),
    creditStore: creditStoreOf(env),
  };
}

function validLabels(metadata) {
  return Object.entries(metadata || {}).filter(
    ([key, value]) => /^[a-z]{1,32}$/.test(key) && typeof value === "string" && /^[\w.:-]{1,128}$/.test(value),
  );
}

/** Up to five id labels the gateway files the call's cost under; never text. */
export function gatewayMetadata(metadata) {
  const entries = validLabels(metadata).slice(0, 5);
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

/** The caller's labels capped at four, and who was asked to pay as the fifth (the console's Who paid panel). */
function attemptMetadataHeader(metadata, payer) {
  const own = validLabels(metadata).filter(([key]) => key !== "payer").slice(0, 4);
  const label = payer?.alias ? payer.alias : payer?.key ? "plan" : "cloudflare";
  return { "cf-aig-metadata": JSON.stringify(Object.fromEntries([...own, ["payer", label]])) };
}

function payersOf(config) {
  const payers = (config.keyAliases || []).map((alias) => ({ name: `alias:${alias}`, alias }));
  if (config.creditKey) payers.push({ name: "plan", key: config.creditKey });
  return payers;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DEFAULT_TIME_ZONE = "America/New_York";

/** "It is now Monday, November 9, 2026, 9:25 am (America/New_York) where they are. …": the day every model is told. */
export function todayLine(now) {
  const w = wallClock(now, DEFAULT_TIME_ZONE);
  const h = w.hour % 12 === 0 ? 12 : w.hour % 12;
  const time = `${h}:${String(w.minute).padStart(2, "0")} ${w.hour < 12 ? "am" : "pm"}`;
  return `It is now ${WEEKDAYS[w.weekday]}, ${MONTHS[w.month - 1]} ${w.day}, ${w.year}, ${time} (${DEFAULT_TIME_ZONE}) where they are. Every date you read or write is worked out from this.`;
}

/**
 * The request body. One round, nothing read back later: the tool list, the
 * system prompt and the message each carry a five-minute cache mark, as a
 * one-off call's do on Tex's road. The day goes in front of the words.
 * `display: "summarized"` asks for the model's thinking back in words (a Claude 5 model thinks by default, so this
 * changes only what comes back), and `cacheTail: false` leaves the message unmarked, for words that change every call.
 *
 * @param {{model: string, system?: string, user: string, tools?: Array, toolChoice?: string, maxTokens?: number, effort?: string, display?: string, cacheTail?: boolean}} call
 */
export function modelBody({ model, system, user, tools = [], toolChoice, maxTokens, effort, display, cacheTail = true }, { now = Date.now() } = {}) {
  const mark = () => ({ type: "ephemeral" });
  const toolList = tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema || { type: "object" } }));
  if (toolList.length > 0) toolList[toolList.length - 1].cache_control = mark();
  const text = `${todayLine(now)}\n\n${user}`;
  return {
    model: model.slice("anthropic/".length),
    max_tokens: Number.isInteger(maxTokens) && maxTokens > 0 ? Math.min(maxTokens, MAX_OUTPUT_TOKENS) : MAX_OUTPUT_TOKENS,
    messages: [{ role: "user", content: [{ type: "text", text, ...(cacheTail === false ? {} : { cache_control: mark() }) }] }],
    ...(typeof system === "string" && system !== "" ? { system: [{ type: "text", text: system, cache_control: mark() }] } : {}),
    ...(toolList.length > 0 ? { tools: toolList } : {}),
    ...(typeof toolChoice === "string" && toolList.some((tool) => tool.name === toolChoice) ? { tool_choice: { type: "tool", name: toolChoice } } : {}),
    ...(EFFORTS.has(effort) ? { output_config: { effort } } : {}),
    ...(display === "summarized" ? { thinking: { type: "adaptive", display } } : {}),
  };
}

/** Whether an error body says this key cannot pay for now. A boolean, nothing else. */
function saysCreditSpent(text) {
  if (typeof text !== "string") return false;
  try {
    const message = JSON.parse(text)?.error?.message;
    return typeof message === "string" && /credit balance|usage limit/i.test(message);
  } catch {
    return false;
  }
}

/** Until when a refused key rests: the date Anthropic gives when it is ahead and within a month, else the usual rest. */
function restUntil(text, clock) {
  let message = "";
  try {
    message = String(JSON.parse(text)?.error?.message ?? "");
  } catch {
    message = "";
  }
  const day = /regain access on (\d{4}-\d{2}-\d{2})(?: at (\d{2}:\d{2}))?/i.exec(message);
  const at = day ? Date.parse(`${day[1]}T${day[2] ?? "00:00"}:00Z`) : NaN;
  return Number.isFinite(at) && at > clock && at - clock <= MAX_REGAIN_MS ? at : clock + CREDIT_REST_MS;
}

const namesThinking = (answer) => answer.status === 400 && /thinking|signature/i.test(answer.text ?? "");

async function readCapped(response) {
  const declared = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > RESPONSE_BYTE_CAP) return null;
  try {
    const text = await response.text();
    return text.length > RESPONSE_BYTE_CAP ? null : text;
  } catch {
    return null;
  }
}

/** One POST, its deadline covering the body as well as the headers. */
async function send(config, json, { payer, metadata, beta = false }, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ROUND_TIMEOUT_MS);
  try {
    let response;
    try {
      response = await fetchImpl(config.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "anthropic-version": ANTHROPIC_VERSION,
          "cf-aig-authorization": `Bearer ${config.token}`,
          "cf-aig-collect-log": "false",
          ...attemptMetadataHeader(metadata, payer),
          ...(beta ? { "anthropic-beta": CONTEXT_BETA } : {}),
          // The plan's key appears here and nowhere else; a stored key is named, never sent.
          ...(payer?.key ? { "x-api-key": payer.key } : {}),
          ...(payer?.alias ? { "cf-aig-byok-alias": payer.alias } : {}),
        },
        body: json,
        signal: controller.signal,
        redirect: "manual",
      });
    } catch (error) {
      // The caught error can quote the request, headers included.
      const timedOut = controller.signal.aborted || error?.name === "AbortError";
      throw new ModelError(timedOut ? "gateway timed out" : "gateway request failed");
    }
    return { status: response?.status ?? null, text: response ? await readCapped(response) : null };
  } finally {
    clearTimeout(timer);
  }
}

/** `send`, once more after a short wait when the provider was busy or the request never got through. */
async function sendWithRetry(config, json, options, fetchImpl, wait) {
  let first;
  try {
    first = await send(config, json, options, fetchImpl);
  } catch (error) {
    if (!(error instanceof ModelError) || error.reason !== "gateway request failed") throw error;
    await wait(RETRY_WAIT_MS);
    return send(config, json, options, fetchImpl);
  }
  if (!RETRY_BUSY.has(first.status)) return first;
  await wait(RETRY_WAIT_MS);
  return send(config, json, options, fetchImpl);
}

const count = (value) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

const namesContextEdits = (answer) => answer.status === 400 && /context_management|context-management/i.test(answer.text ?? "");

/**
 * One request body, as it is, through the payers in turn: `{ status, text, paidBy, payer, refusal }`, the status and
 * capped text of the answer that ended it (a 200, or the refusal no further payer could change), `refusal` naming
 * only what a 400 was about (`"thinking"`, `"context_management"`, or null). Throws a `ModelError` only when the
 * request never got an answer. `askModel` and Tex's `tex_model` round (`tools/texModel.js`) both send through here.
 *
 * @param {object} body the Messages request body
 * @param {{url: string, token: string, creditKey: ?string, keyAliases?: string[], creditStore?: object|null}} config
 * @param {{metadata?: object, fetchImpl?: Function, now?: () => number, wait?: (ms: number) => Promise<void>, creditStore?: object|null, creditCache?: object}} [options]
 */
export async function sendModelBody(body, config, options = {}) {
  if (!config) throw new ModelError("gateway not configured");
  const fetchImpl = options.fetchImpl || ((...args) => globalThis.fetch(...args));
  const now = options.now || Date.now;
  const wait = options.wait || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const store = options.creditStore === undefined ? config.creditStore ?? null : options.creditStore;
  const rest = { store, ...(options.creditCache ? { cache: options.creditCache } : {}) };
  // A lone half of a surrogate pair becomes U+FFFD instead of a 400 for the whole request.
  const json = JSON.stringify(body, (_key, value) => (typeof value === "string" ? value.toWellFormed() : value));
  const beta = body?.context_management !== undefined;
  const sendIt = (payer) => sendWithRetry(config, json, { payer, metadata: options.metadata, beta }, fetchImpl, wait);

  let paidBy = "cloudflare";
  let servedBy = null;
  let answer = null;
  const clock = now();
  for (const payer of payersOf(config)) {
    if (await payerSkipped(payer.name, clock, rest)) continue;
    answer = await sendIt(payer);
    if (answer.status === 200) {
      paidBy = "credit";
      servedBy = payer.name;
      await noteCreditPaid(payer.name, rest);
      break;
    } else if (saysCreditSpent(answer.text) || answer.status === 402) {
      await noteCreditSpent(payer.name, restUntil(answer.text, clock), rest);
      answer = null;
    } else if (RETRY_WITHOUT_KEY.has(answer.status) || (payer.alias && answer.status === 400 && !namesThinking(answer))) {
      console.log(JSON.stringify({ event: "ai_gateway_payer_refused", payer: payer.name, status: answer.status }));
      answer = null;
    } else {
      // A refusal no other payer would change ends it.
      break;
    }
  }
  if (!answer) answer = await sendIt(null);
  const refusal = namesThinking(answer) ? "thinking" : namesContextEdits(answer) ? "context_management" : null;
  return { status: answer.status, text: answer.text, paidBy, payer: servedBy, refusal };
}

/**
 * One round: the model's words, its tool calls, the token counts and who paid
 * (`"credit"` for a key, `"cloudflare"` for Unified Billing). Throws a
 * `ModelError` on any failure.
 *
 * @param {{model: string, system?: string, user: string, tools?: Array, toolChoice?: string, maxTokens?: number, effort?: string, display?: string, cacheTail?: boolean}} call
 * @param {{url: string, token: string, creditKey: ?string, keyAliases?: string[], creditStore?: object|null}} config
 * @param {{metadata?: object, fetchImpl?: Function, now?: () => number, wait?: (ms: number) => Promise<void>, creditStore?: object|null, creditCache?: object}} [options]
 */
export async function askModel(call, config, options = {}) {
  if (!config) throw new ModelError("gateway not configured");
  if (!isGatewayModel(call.model)) throw new ModelError("model not allowed");
  const now = options.now || Date.now;
  let body = modelBody(call, { now: now() });
  if (/haiku/i.test(call.model)) {
    const fit = fitHaikuBody(body);
    if (fit.shed > 0) {
      body = fit.body;
      console.log(JSON.stringify({ event: "model_prompt_budget", before: fit.before, after: fit.after, shed: fit.shed }));
    }
  }
  const answer = await sendModelBody(body, config, { ...options, now });
  if (answer.status !== 200) throw new ModelError(`status ${answer.status ?? "none"}`, answer.status);
  const { paidBy, payer } = answer;

  if (answer.text === null) throw new ModelError("response too large", 200);
  let parsed;
  try {
    parsed = JSON.parse(answer.text);
  } catch {
    throw new ModelError("response not json", 200);
  }
  if (!parsed || typeof parsed !== "object") throw new ModelError("response not json", 200);
  const blocks = Array.isArray(parsed.content) ? parsed.content : [];
  const usage = parsed.usage && typeof parsed.usage === "object" ? parsed.usage : {};
  return {
    text: blocks.filter((block) => block?.type === "text" && typeof block.text === "string").map((block) => block.text).join(""),
    // The thinking in words, when `display` asked for it; "" otherwise.
    thinking: blocks.filter((block) => block?.type === "thinking" && typeof block.thinking === "string").map((block) => block.thinking.trim()).filter(Boolean).join("\n\n"),
    toolCalls: blocks
      .filter((block) => block?.type === "tool_use" && typeof block.name === "string")
      .map((block) => ({
        id: String(block.id ?? ""),
        name: block.name,
        args: block.input && typeof block.input === "object" && !Array.isArray(block.input) ? block.input : {},
      })),
    stop: parsed.stop_reason ?? null,
    usage: {
      input: count(usage.input_tokens),
      output: count(usage.output_tokens),
      cacheRead: count(usage.cache_read_input_tokens),
      cacheWrite: count(usage.cache_creation_input_tokens),
    },
    paidBy,
    payer,
  };
}

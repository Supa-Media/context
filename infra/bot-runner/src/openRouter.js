/**
 * A bot's runs paid with an OpenRouter key (Seyi, 2026-12-27): any model its card names (`openrouter-key`), or DeepSeek
 * Flash on a DeepSeek card whose key is OpenRouter's. OpenRouter sells one model from dozens of
 * companies and picks between them by price, so the intercept that adds the key also writes what each request may use:
 * one model, from the companies chosen for it. Whatever model the box asks for, a run can't reach another model or a
 * company nobody chose, and the key opens nothing on OpenRouter but messages.
 */

export const OPENROUTER_HOST = "openrouter.ai";
/** The version `deepseek-flash` names on DeepSeek's own service. */
export const OPENROUTER_MODEL = "deepseek/deepseek-v4.1-flash-1214";
/**
 * Who may serve it, by OpenRouter's name for each exact offer (a company may also sell a dearer, faster one). Both are
 * US companies that OpenRouter lists as keeping nothing, serving it at 8 bits, on Dec 27, 2026. In order, not balanced:
 * text is cached only where it was sent, and most of a bot's text is cached.
 * - Pareto Inference: about a third of DeepSeek's own off-peak price, cached text included.
 * - CoreWeave: DeepSeek's off-peak price. The backup.
 */
export const OPENROUTER_PROVIDERS = Object.freeze(["pareto-inference/fp8", "coreweave/fp8"]);
/**
 * What they charge per million tokens, the dearer of the two for each, as OpenRouter listed it on Dec 27, 2026. DeepSeek's
 * own peak rate, with cached text at a tenth of new, made a run of about a dollar count as $10.89 and used up the day's limit.
 */
export const OPENROUTER_PRICE = Object.freeze({ inPerM: 0.15, outPerM: 0.6, cachePerM: 0.003, cacheWritePerM: 0.15 });
/** What a request keeps. The rest could name other models or companies, or buy something beside the answer. */
const FIELDS = ["messages", "system", "max_tokens", "stream", "temperature", "top_p", "top_k", "stop_sequences", "metadata", "thinking", "tool_choice", "output_config", "context_management", "cache_control"];
/** A tool the box runs itself. One with a type of its own (web search, another model's advice) runs at OpenRouter. */
const isOwnTool = (tool) => tool !== null && typeof tool === "object" && (tool.type === undefined || tool.type === "custom");
/** `content` without its documents, those inside a tool's answer included: OpenRouter has a PDF read by another company. */
const withoutDocuments = (content) => (!Array.isArray(content) ? content : content.map((block) => {
  if (block?.type === "document") return { type: "text", text: "[A document was left out: this model can't be sent files. Read it as text instead.]" };
  return Array.isArray(block?.content) ? { ...block, content: withoutDocuments(block.content) } : block;
}));
const MODEL = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/;
const HOST = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9._-]+)*$/;
/**
 * What the gateway chose for the key: `true` (a DeepSeek card: the model and companies above) or `{model, hosts, private}`,
 * the card's model and who may serve it, in order (`apps/mcp/src/botRunner/openRouterCatalog.js`). `private: false` is a
 * model nobody offers privately: its host may keep what it is sent, and never train on it. Null for anything else.
 */
export function openRouterChoice(value) {
  if (value === true) return true;
  const { model, hosts } = value !== null && typeof value === "object" ? value : {};
  if (typeof model !== "string" || !MODEL.test(model) || !Array.isArray(hosts) || hosts.length === 0 || hosts.length > 8) return null;
  return hosts.every((host) => typeof host === "string" && HOST.test(host)) ? { model, hosts: [...hosts], private: value.private !== false } : null;
}
// On a computer the CLI addresses Anthropic's API locally. Its per-turn metadata precedes even the shared
// instructions, breaking prefix reuse. For pinned Flash keep the same attribution as the CLI on a custom URL.
const CLI_TURN = /^(x-anthropic-billing-header: cc_version=\d+\.\d+\.\d+\.[a-f0-9]{3}; cc_entrypoint=sdk-cli;) cch=[a-f0-9]{5}; cc_prompt_id=[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}; cc_turn_origin=sdk; cc_prompt_index=\d+; cc_turn_index=\d+;$/;
const PATHS = new Set(["/api/v1/messages", "/api/v1/messages/count_tokens"]);

const refused = (status, type, message) => Response.json({ type: "error", error: { type, message } }, { status });

/** The request to send in place of the box's, with `headers` (the key among them), or the refusal to answer. */
export async function openRouterRequest(request, url, headers, picked = true) {
  const choice = openRouterChoice(picked);
  if (choice === null) return refused(403, "permission_error", "No model was chosen for this key.");
  const { model, hosts, private: isPrivate } = choice === true ? { model: OPENROUTER_MODEL, hosts: OPENROUTER_PROVIDERS, private: true } : choice;
  if (request.method !== "POST" || !PATHS.has(url.pathname)) return refused(403, "permission_error", "This key only sends messages.");
  let body;
  try {
    body = JSON.parse(await request.text());
  } catch {
    body = null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return refused(400, "invalid_request_error", "The request isn't JSON.");
  if (choice === true && body.model === "deepseek-v4-pro") return refused(400, "invalid_request_error", "Only DeepSeek Flash runs on an OpenRouter key.");
  const kept = Object.fromEntries(FIELDS.filter((field) => body[field] !== undefined).map((field) => [field, body[field]]));
  const first = Array.isArray(kept.system) && kept.system[0];
  if (choice === true && first?.type === "text" && typeof first.text === "string") first.text = first.text.replace(CLI_TURN, "$1");
  if (Array.isArray(body.messages)) kept.messages = body.messages.map((each) => (Array.isArray(each?.content) ? { ...each, content: withoutDocuments(each.content) } : each));
  if (Array.isArray(body.tools)) {
    kept.tools = body.tools.filter(isOwnTool);
    // Asked with no tool left, the model would make the search results up.
    if (body.tools.length > 0 && kept.tools.length === 0) return refused(400, "invalid_request_error", "Web search isn't available on this key.");
  }
  headers.delete("content-length");
  // OpenRouter's own headers can keep an answer there.
  for (const name of [...headers.keys()]) if (name.startsWith("x-openrouter-")) headers.delete(name);
  // A company's name also reaches its dearer, faster service, which the run isn't priced at: `default` leaves that out.
  const provider = { only: hosts, order: hosts, data_collection: "deny", ...(isPrivate ? { zdr: true } : {}) };
  return new Request(url.href, { method: "POST", headers, body: JSON.stringify({ ...kept, model, provider, ...(choice === true ? {} : { service_tier: "default" }) }), redirect: "manual", signal: request.signal });
}

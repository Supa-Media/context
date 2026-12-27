/**
 * A bot's DeepSeek runs paid with an OpenRouter key (Seyi, 2026-12-27). OpenRouter sells one model from dozens of
 * companies and picks between them by price, so the intercept that adds the key also writes what each request may use:
 * DeepSeek Flash alone, from the companies named here. Whatever model the box asks for, a run can't reach a Claude
 * model or a company nobody chose, and the key opens nothing on OpenRouter but messages.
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
/** What a request keeps. The rest could name other models or companies, or buy something beside the answer. */
const FIELDS = ["messages", "system", "max_tokens", "stream", "temperature", "top_p", "top_k", "stop_sequences", "metadata", "thinking", "tool_choice", "output_config", "context_management", "cache_control"];
/** A tool the box runs itself. One with a type of its own (web search, another model's advice) runs at OpenRouter. */
const isOwnTool = (tool) => tool !== null && typeof tool === "object" && (tool.type === undefined || tool.type === "custom");
/** `content` without its documents, those inside a tool's answer included: OpenRouter has a PDF read by another company. */
const withoutDocuments = (content) => (!Array.isArray(content) ? content : content.map((block) => {
  if (block?.type === "document") return { type: "text", text: "[A document was left out: this model can't be sent files. Read it as text instead.]" };
  return Array.isArray(block?.content) ? { ...block, content: withoutDocuments(block.content) } : block;
}));
const PATHS = new Set(["/api/v1/messages", "/api/v1/messages/count_tokens"]);

const refused = (status, type, message) => Response.json({ type: "error", error: { type, message } }, { status });

/** The request to send in place of the box's, with `headers` (the key among them), or the refusal to answer. */
export async function openRouterRequest(request, url, headers) {
  if (request.method !== "POST" || !PATHS.has(url.pathname)) return refused(403, "permission_error", "This key only sends messages.");
  let body;
  try {
    body = JSON.parse(await request.text());
  } catch {
    body = null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return refused(400, "invalid_request_error", "The request isn't JSON.");
  if (body.model === "deepseek-v4-pro") return refused(400, "invalid_request_error", "Only DeepSeek Flash runs on an OpenRouter key.");
  const kept = Object.fromEntries(FIELDS.filter((field) => body[field] !== undefined).map((field) => [field, body[field]]));
  if (Array.isArray(body.messages)) kept.messages = body.messages.map((each) => (Array.isArray(each?.content) ? { ...each, content: withoutDocuments(each.content) } : each));
  if (Array.isArray(body.tools)) {
    kept.tools = body.tools.filter(isOwnTool);
    // Asked with no tool left, the model would make the search results up.
    if (body.tools.length > 0 && kept.tools.length === 0) return refused(400, "invalid_request_error", "Web search isn't available on this key.");
  }
  headers.delete("content-length");
  // OpenRouter's own headers can keep an answer there.
  for (const name of [...headers.keys()]) if (name.startsWith("x-openrouter-")) headers.delete(name);
  const provider = { only: OPENROUTER_PROVIDERS, order: OPENROUTER_PROVIDERS, data_collection: "deny", zdr: true };
  return new Request(url.href, { method: "POST", headers, body: JSON.stringify({ ...kept, model: OPENROUTER_MODEL, provider }), redirect: "manual", signal: request.signal });
}

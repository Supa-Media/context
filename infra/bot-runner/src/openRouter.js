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
  // Fields that name other models or another route, beside the ones set here.
  for (const field of ["models", "route", "preset", "plugins"]) delete body[field];
  headers.delete("content-length");
  const provider = { only: OPENROUTER_PROVIDERS, order: OPENROUTER_PROVIDERS, data_collection: "deny", zdr: true };
  return new Request(url.href, { method: "POST", headers, body: JSON.stringify({ ...body, model: OPENROUTER_MODEL, provider }), redirect: "manual" });
}

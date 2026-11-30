/**
 * `/tex-eval/*` passed untouched to Tex's eval service over the `TEX_EVAL_HTTP` service binding, so Tex's Test Set
 * workflow (in Tex's own repository) keeps reaching it at the gateway's address until that service has a hostname of
 * its own. The service checks the caller itself (GitHub OIDC, main's workflow only); the gateway adds nothing and
 * reads nothing. The search Test Set's four paths are answered by the gateway's own door first
 * (`search/testSet/door.js`). Without the binding (self-hosting, a preview) the paths are not found.
 */

export const TEX_EVAL_PREFIX = "/tex-eval/";

export function isTexEvalPath(pathname) {
  return typeof pathname === "string" && pathname.startsWith(TEX_EVAL_PREFIX);
}

export async function passToTexEval(request, env) {
  const service = env?.TEX_EVAL_HTTP;
  if (typeof service?.fetch !== "function") return Response.json({ error: "not_found" }, { status: 404 });
  const res = await service.fetch(request);
  const out = new Response(res.body, res);
  out.headers.set("Access-Control-Allow-Origin", "*");
  return out;
}

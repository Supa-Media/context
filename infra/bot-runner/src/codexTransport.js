// A private, disposable transport for the managed CLI. No restored workspace,
// bot code, grants, persistent credential files or caller-selected destinations.
import { objectByName } from "../../../packages/shared/src/texContract/objectPlace.cjs";
import { freshOptions } from "./workspace.js";

const routes = new Set([
  "GET /backend-api/wham/accounts/check",
  "GET /backend-api/codex/models",
  "POST /backend-api/codex/responses",
  "POST /backend-api/codex/responses/compact",
]);

export async function sendCodex(env, request) {
  const url = new URL(request.url);
  const account = request.headers.get("chatgpt-account-id");
  if (url.origin !== "https://chatgpt.com" || !routes.has(request.method + " " + url.pathname) ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(account ?? "") ||
      !request.headers.get("authorization")?.startsWith("Bearer ") ||
      request.headers.has("upgrade")) return new Response(null, { status: 400 });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(account));
  const name = "codex-transport:v1:" + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
  const binding = env.BOT_RUNNER_DO;
  const stub = objectByName(binding, name);
  const compact = url.pathname.endsWith("/compact");
  try {
    const response = await stub.fetch(new Request("http://transport" + url.pathname + url.search, request));
    if (!response.ok || compact) {
      console.log(JSON.stringify({ worker: "bot-runner", event: "codex_response", compact, status: response.status }));
    }
    return response;
  } catch (error) {
    console.log(JSON.stringify({ worker: "bot-runner", event: "codex_transport_error", compact }));
    throw error;
  }
}

// Static source passed as the entrypoint. No interpolation of request data.
// Node HTTPS streams the CLI's compressed requests and SSE responses unchanged.
export const server = String.raw`
const http = require("node:http");
const https = require("node:https");
const routes = new Set(${JSON.stringify([...routes])});
http.createServer((req, res) => {
  if (req.url === "/ready") return res.writeHead(204).end();
  const path = req.url.split("?")[0];
  if (!routes.has(req.method + " " + path) || !req.headers.authorization ||
      !req.headers["chatgpt-account-id"]) return res.writeHead(400).end();
  const headers = {};
  for (const key of ["authorization","chatgpt-account-id","x-openai-account-routing-override",
    "user-agent","accept","version","originator","content-type","content-encoding",
    "openai-beta","session_id","conversation_id","x-codex-turn-state","x-codex-turn-metadata",
    "x-codex-beta-features","x-openai-subagent","x-client-request-id"]) {
    if (req.headers[key]) headers[key] = req.headers[key];
  }
  const upstream = https.request({
    hostname: "chatgpt.com", method: req.method, path: req.url, headers, agent: false,
  }, reply => {
    const safe = {};
    for (const key of ["content-type","content-encoding","cf-mitigated","retry-after",
      "x-request-id","x-codex-turn-state","x-models-etag","x-model-slug","etag"]) {
      if (reply.headers[key]) safe[key] = reply.headers[key];
    }
    res.writeHead(reply.statusCode, safe);
    reply.on("error", () => res.destroy());
    reply.pipe(res);
  });
  upstream.on("error", () => res.headersSent ? res.destroy() : res.writeHead(502).end());
  upstream.setTimeout(120000, () => upstream.destroy());
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
}).listen(8080, "0.0.0.0");
`;

export async function transportFetch(ctx, request) {
  const box = ctx.container;
  if (!box.running) {
    box.start(freshOptions(box, { enableInternet: true, entrypoint: ["node", "-e", server] }));
    ctx.waitUntil(box.monitor().catch(() => null));
  }
  await box.setInactivityTimeout(180000);
  const port = box.getTcpPort(8080);
  // Retry only readiness. Never replay a model turn.
  for (let i = 0; i < 80; i++) {
    const ready = await port.fetch("http://transport/ready").catch(() => null);
    if (ready?.status === 204) return port.fetch(request);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return new Response(null, { status: 503 });
}

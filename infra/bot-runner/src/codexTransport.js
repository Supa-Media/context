// A private, disposable transport for the managed CLI. No restored workspace,
// bot code, grants, persistent credential files or caller-selected destinations.
import { boxOf } from "./box.js";
import { objectByName } from "../../../packages/shared/src/texContract/objectPlace.cjs";
import { freshOptions } from "./workspace.js";
import { codexFailure } from "./codexFailure.js";
import { turnLine } from "./codexLine.js";

// A 400 may become a generic CLI error. Inspect a bounded copy only for
// JSON rejections. Never log arbitrary provider fields or read an SSE stream.
async function rejectionReason(response) {
  if (!/^application\/json\b/i.test(response.headers.get("content-type") ?? "") || !response.body) return "other";
  const reader = response.clone().body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  const timer = setTimeout(cancel, 1000);
  try {
    const bytes = new Uint8Array(8192);
    let size = 0;
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) return "other";
      bytes.set(value, size);
      size += value.length;
    }
    const error = JSON.parse(new TextDecoder().decode(bytes.subarray(0,size)))?.error;
    if (typeof error?.code === "string") {
      const code = codexFailure(error.code);
      if (!["empty","other","invalid","input"].includes(code)) return code;
    }
    const reason = codexFailure(error?.message);
    if (!["empty","other"].includes(reason)) return reason;
    return error?.type === "invalid_request_error" ? "input" : "other";
  } catch {
    return "other";
  } finally {
    clearTimeout(timer);
    cancel();
  }
}

const routes = new Set([
  "GET /backend-api/wham/accounts/check",
  "GET /backend-api/codex/models",
  "POST /backend-api/codex/responses",
  "POST /backend-api/codex/responses/compact",
]);

/** Whose request it is, for the waiting line alone (`codexLine.js`). `server` below passes neither on. */
const LINE_BOT = "x-context-line-bot";
const LINE_OWN = "x-context-line-own";

/** `trusted`: the gateway asks, whose word on the bot is taken. A bot's own box is known by its Codex, whatever it says. */
export async function sendCodex(env, request, { trusted = false } = {}) {
  const url = new URL(request.url);
  const account = request.headers.get("chatgpt-account-id");
  if (url.origin !== "https://chatgpt.com" || !routes.has(request.method + " " + url.pathname) ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(account ?? "") ||
      !request.headers.get("authorization")?.startsWith("Bearer ") ||
      request.headers.has("upgrade")) return new Response(null, { status: 400 });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(account));
  // A container keeps the program it started with: a change to `server` below needs the next number here.
  const name = "codex-transport:v2:" + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
  const binding = env.BOT_RUNNER_DO;
  const stub = objectByName(binding, name);
  const compact = url.pathname.endsWith("/compact");
  try {
    const headers = new Headers(request.headers);
    if (!trusted) {
      headers.set(LINE_BOT, request.headers.get("x-codex-installation-id") ?? "");
      headers.delete(LINE_OWN);
    }
    const response = await stub.fetch(new Request("http://transport" + url.pathname + url.search, new Request(request, { headers, signal: request.signal })));
    if (!response.ok || compact) {
      const reason = response.status === 400 ? await rejectionReason(response).catch(() => "other") : undefined;
      console.log(JSON.stringify({ worker: "bot-runner", event: "codex_response", compact, status: response.status, reason }));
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
  // Codex's own families go whole, from a bot's box as from a person's computer. "session-id" and "thread-id" are how
  // ChatGPT finds a conversation it has already read: without them it reads all of it again on every request.
  for (const key of Object.keys(req.headers))
    if (/^(session-id|thread-id|x-(codex|openai)-[a-z0-9-]+)$/.test(key)) headers[key] = req.headers[key];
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

/** One line per account, since each account has one of these objects. */
const lines = new WeakMap();

export async function transportFetch(ctx, request) {
  if (!lines.has(ctx)) lines.set(ctx, turnLine());
  const who = { bot: request.headers.get(LINE_BOT) ?? "", own: request.headers.get(LINE_OWN) === "1" };
  return await lines.get(ctx)(request, (one) => throughBox(ctx, one), who);
}

async function throughBox(ctx, request) {
  const box = boxOf(ctx);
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

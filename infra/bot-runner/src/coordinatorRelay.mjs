/**
 * One connection to Context for a whole coordinator run (SUPA-325, the box only). Every turn is a new `claude -p` or
 * `codex exec`, and each opened its own connection and asked for the same instructions and tool list: on 2026-12-24
 * one bot opened 118 in 30 minutes, a load its whole workspace felt. The loop (`coordinator.mjs`) listens here, on this
 * box's own address, and a turn connects to it: what a connection asks for as it opens is fetched once and kept, and
 * every tool call goes to Context as it came, with the caller's own headers. It holds no key: the turn sends the same
 * placeholder it would send Context, and the runner's intercept outside the box still puts the bot's grant on it. Its
 * address has a random part, so a web page a thread opens in the box's browser can't call it.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

/** What a client asks for as it connects; the answer is the same for one grant. */
const OPENING = new Set(["initialize", "server/discover", "tools/list"]);
/** Then asked for again, so a run that lasts hours sees a tool that was added meanwhile. */
export const KEEP_MS = 30 * 60_000;
const MAX_BODY = 32 * 1024 * 1024;
const PASSED = /^(authorization|content-type|accept|user-agent|mcp-[a-z0-9-]+)$/;
const TIMEOUT_MS = 180_000;

/** Listens on a free port of this box: `{ url, close }`. Rejects when it can't, and the caller goes to `target` itself. */
export async function startRelay(target, { request = fetch, now = Date.now, keepMs = KEEP_MS } = {}) {
  const kept = new Map(); // one opening question to { at, answer }: a promise, so turns that ask together ask once
  const forward = async (headers, body, signal) => {
    const response = await request(target, { method: "POST", redirect: "error", headers, body, signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    return { status: response.status, type: response.headers.get("content-type") ?? "application/json", body: Buffer.from(await response.arrayBuffer()) };
  };
  const opening = async (message, headers, body, signal) => {
    const { id, params, method } = message;
    const key = JSON.stringify([method, params?.protocolVersion ?? null, params?.cursor ?? null, headers["mcp-protocol-version"] ?? null, headers.authorization ?? null]);
    const old = kept.get(key);
    if (old && now() - old.at < keepMs) {
      const result = await old.result;
      if (result) return { status: 200, type: "application/json", body: Buffer.from(JSON.stringify({ jsonrpc: "2.0", id, result })) };
    }
    let keep;
    const entry = { at: now(), result: new Promise((resolve) => { keep = resolve; }) };
    kept.set(key, entry);
    let answer, result = null;
    try {
      answer = await forward(headers, body, signal);
      // Only a plain, whole answer is kept: a refusal or an error is this caller's alone, and the next one asks again.
      if (answer.status === 200) try { result = JSON.parse(answer.body.toString("utf8")).result ?? null; } catch { /* not kept */ }
      return answer;
    } finally {
      keep(result);
      if (!result && kept.get(key) === entry) kept.delete(key);
    }
  };
  const path = "/" + randomUUID();
  const server = createServer(async (req, res) => {
    const send = ({ status, type, body }) => { res.writeHead(status, type ? { "Content-Type": type } : {}); res.end(body); };
    if (req.url !== path) { req.resume(); return send({ status: 404 }); }
    // Context has no stream to open and no session to end; a client that asks is told so and goes on without.
    if (req.method !== "POST") { req.resume(); return send({ status: 405 }); }
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) return send({ status: 413 }); chunks.push(chunk); }
      const body = Buffer.concat(chunks);
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([name, value]) => PASSED.test(name) && typeof value === "string"));
      let message = null;
      try { message = JSON.parse(body.toString("utf8")); } catch { /* Context says what is wrong with it */ }
      const asks = message?.id !== undefined && message?.id !== null;
      if (!asks && message?.method === "notifications/initialized") return send({ status: 202 });
      send(asks && OPENING.has(message.method) ? await opening(message, headers, body, gone.signal) : await forward(headers, body, gone.signal));
    } catch {
      if (!res.headersSent && !res.destroyed) send({ status: 502 });
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  server.unref();
  return { url: `http://127.0.0.1:${server.address().port}${path}`, close: () => { server.closeAllConnections(); server.close(); } };
}

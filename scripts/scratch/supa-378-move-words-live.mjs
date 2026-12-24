/**
 * SUPA-378 scratch: what the move tools say, read over HTTP from the real gateway in the real Worker runtime. Adapted from Bug Basher's chatgptLive.mjs. Copy to apps/mcp/test/ to run. The dry run check fails here: the stand-in serves an empty file list.
 *
 * `chatgptParity.test.mjs` calls the gateway's code inside Node. This starts `wrangler dev` on the gateway as it is in
 * this checkout and asks `/mcp` what ChatGPT asks: the handshake, the tool list, and calls whose answers
 * once named a tool ChatGPT does not have. Only the control plane is a stand-in (the suite's `controlPlaneStub.mjs`,
 * served on a port); there is no real account, key or note. Not part of `pnpm test`.
 *
 *   node --import ./apps/mcp/test/tsRegister.mjs apps/mcp/test/chatgptLive.mjs [port]
 *
 * On a branch: Actions, Collaboration, Run workflow, `what: chatgpt`.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { R2Store } from "../src/store/r2.js";
import { createControlPlaneStub } from "./controlPlaneStub.mjs";

const MCP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.argv[2] ?? 8799);
const CONTROL = PORT + 100;
const GATEWAY = `http://127.0.0.1:${PORT}`;
const SECRET = "local-verification-secret-not-real";
const TOKEN = "cat_local_verification_token_ana";
/** Names OpenAI's review refused, or that the same fault left behind. ChatGPT is offered none of them. */
const ABSENT = /(?<!\w)(?:vault_add_link|vault_list|app_read|app_change|write_note|slack_api|vault_api|calendar_event|google_chat|forward_rule|manage (?:connect|connect_google|pair_device|area))(?!\w)/g;

let failed = 0;
const check = (label, passed, detail = "") => {
  if (!passed) failed += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${label}${detail ? `: ${detail}` : ""}`);
};

const state = mkdtempSync(join(tmpdir(), "chatgpt-live-"));
const controlPlane = createControlPlaneStub({ origin: `http://127.0.0.1:${CONTROL}`, secret: SECRET });
controlPlane.addWorkspace("ws_live", "live", { provider: "r2-binding", bindingName: "LOCAL_BUCKET", capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true }, status: "active" });
controlPlane.serveTree("ws_live", new R2Store({ get: async () => null, head: async () => null, list: async () => ({ objects: [], truncated: false }) }));
await controlPlane.addGrant({ accessToken: TOKEN, workspaceId: "ws_live", role: "owner", scopes: ["context:read", "context:write", "context:private"] });
// The gateway, in its own process, reaches the stand-in through this port.
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  try {
    const answer = await controlPlane.handle(`http://127.0.0.1:${CONTROL}${req.url}`, { method: req.method, headers: { Authorization: req.headers.authorization ?? "", "Content-Type": "application/json" }, body: Buffer.concat(chunks).toString() });
    res.writeHead(answer.status, { "content-type": "application/json" });
    res.end(await answer.text());
  } catch (error) {
    console.log(`      stand-in ${req.url}: ${error.message}`);
    res.writeHead(500).end("{}");
  }
});
await new Promise((resolve) => server.listen(CONTROL, "127.0.0.1", resolve));
const worker = spawn("npx", ["wrangler", "dev", "--config", "wrangler.local-verify.toml", "--port", String(PORT), "--inspector-port", String(PORT + 200), "--local", "--persist-to", state,
  "--var", `CONTROL_PLANE_URL:http://127.0.0.1:${CONTROL}`, "--var", `PUBLIC_ORIGIN:${GATEWAY}`], { cwd: MCP_DIR, stdio: ["ignore", "pipe", "pipe"], detached: true });
let log = "";
for (const stream of [worker.stdout, worker.stderr]) stream.on("data", (chunk) => { log += chunk; });
// `npx` is in front of the runtime, so the whole process group is stopped.
process.on("exit", () => { try { process.kill(-worker.pid, "SIGTERM"); } catch { /* already gone */ } rmSync(state, { recursive: true, force: true }); });

let id = 0;
async function rpc(method, params = {}, token = TOKEN) {
  const response = await fetch(`${GATEWAY}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.text();
  const line = body.split("\n").find((l) => l.startsWith("data: "));
  let result;
  try { result = JSON.parse(line ? line.slice(6) : body).result; } catch { /* not JSON: the status says why */ }
  if (!result) console.log(`      ${method}: HTTP ${response.status} ${body.slice(0, 300)}`);
  return { status: response.status, result };
}
const stale = (value) => [...new Set((typeof value === "string" ? value : JSON.stringify(value ?? "")).match(ABSENT) ?? [])];

try {
  const deadline = Date.now() + 60_000;
  let up = false;
  while (!up && Date.now() < deadline && worker.exitCode === null) {
    up = await fetch(`${GATEWAY}/.well-known/oauth-protected-resource/mcp`, { signal: AbortSignal.timeout(5_000) }).then((r) => r.ok, () => false);
    if (!up) await new Promise((r) => setTimeout(r, 300));
  }
  if (!up) throw new Error(`the gateway did not start\n${log.slice(-4000)}`);

  check("a call with no sign-in is refused", (await rpc("tools/list", {}, null)).status === 401);
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "live", version: "1" } });
  const tools = (await rpc("tools/list")).result?.tools ?? [];
  console.log("      listed: " + tools.map((t) => t.name).join(", "));
  const call = async (name, args) => { const { result } = await rpc("tools/call", { name, arguments: args }); return (result?.content ?? []).map((p) => p.text ?? "").join("\n"); };
  for (const about of ["move_folder", "move", "move_many", "archive"]) {
    const words = await call("orient", { about });
    const said = words.split(/(?<=\.) /).filter((l) => /relative link/i.test(l)).join(" ");
    check("orient about " + about, /usually keep their text/.test(words) && !/recomputed/.test(words), said || words.slice(0, 200));
  }
  console.log("      " + (await call("write", { path: "projects/p/in.md", content: "# In\n\n[out](../../inbox/a.md)\n" })).split("\n")[0]);
  for (const [n, x] of [["manage", { action: "move_folder", args: { source: "projects/p", destination: "archive/projects/p", dry_run: true } }]]) {
    const dry = await call(n, x); check("folder dry run through " + n, /usually keeps its text and can break/.test(dry), dry.slice(0, 600)); }
} catch (error) {
  check("the run finished", false, error.message);
} finally {
  
  server.close();
}
console.log(failed ? `${failed} failed` : "All passed");
process.exit(failed ? 1 : 0);

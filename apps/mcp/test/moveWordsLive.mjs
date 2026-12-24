/**
 * What an assistant is told about a moved note's own links, read over HTTP from the real gateway in the real Worker
 * runtime (SUPA-378).
 *
 * `keyedFolderMove.test.mjs` checks the same words inside Node. This starts `wrangler dev` on the gateway as it is in
 * this checkout and asks `/mcp` for the four move tools' descriptions, then for a folder dry run. It prints the words
 * it got. Only the control plane is a stand-in (the suite's `controlPlaneStub.mjs`, served on a port), so sign-in and
 * real stored notes are not covered. Not part of `pnpm test`.
 *
 *   node --import ./apps/mcp/test/tsRegister.mjs apps/mcp/test/moveWordsLive.mjs [port]
 *
 * On a branch: Actions, Collaboration, Run workflow, `what: moves`.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { createControlPlaneStub } from "./controlPlaneStub.mjs";

const MCP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.argv[2] ?? 8799);
const CONTROL = PORT + 100;
const GATEWAY = `http://127.0.0.1:${PORT}`;
const SECRET = "local-verification-secret-not-real";
const TOKEN = "cat_local_verification_token_ana";
let failed = 0;
const check = (label, passed, detail = "") => {
  if (!passed) failed += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${label}${detail ? `: ${detail}` : ""}`);
};

const state = mkdtempSync(join(tmpdir(), "move-words-live-"));
const controlPlane = createControlPlaneStub({ origin: `http://127.0.0.1:${CONTROL}`, secret: SECRET });
controlPlane.addWorkspace("ws_live", "live", { provider: "r2-binding", bindingName: "LOCAL_BUCKET", capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true }, status: "active" });
// The folder the dry run is asked about, in the stand-in's file list.
const FILES = new Map([["projects/p/plan.md", "# Plan\n\n[thread](../../inbox/a.md)\n"], ["inbox/a.md", "# A\n"]]);
controlPlane.serveTree("ws_live", {
  async list({ prefix = "" } = {}) {
    return { objects: [...FILES.keys()].filter((key) => key.startsWith(prefix)).sort().map((key) => ({ key, etag: "v1" })), truncated: false };
  },
  async get(key) {
    return FILES.has(key) ? { text: async () => FILES.get(key), etag: "v1" } : null;
  },
});
await controlPlane.addGrant({ accessToken: TOKEN, workspaceId: "ws_live", role: "owner", scopes: ["context:read", "context:write", "context:private"] });
// The gateway, in its own process, reaches the stand-in through this port.
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  try {
    const answer = await controlPlane.handle(`http://127.0.0.1:${CONTROL}${req.url}`, { method: req.method, headers: { Authorization: req.headers.authorization ?? "", "Content-Type": "application/json" }, body: Buffer.concat(chunks).toString() });
    res.writeHead(answer.status, { "content-type": "application/json" });
    const text = await answer.text();
    // Real workspaces keep notes at their ids ("keys"), and the folder dry run's words are that layout's.
    res.end(text.includes('"binding"') ? JSON.stringify({ ...JSON.parse(text), idLayout: "keys", keyed: true }) : text);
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
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.text();
  const line = body.split("\n").find((l) => l.startsWith("data: "));
  let result;
  try { result = JSON.parse(line ? line.slice(6) : body).result; } catch { /* not JSON: the status says why */ }
  if (!result) console.log(`      ${method}: HTTP ${response.status} ${body.slice(0, 300)}`);
  return { status: response.status, result };
}
const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).result?.content?.map((part) => part.text ?? "").join("\n") ?? "";
/** The sentences of an answer that speak of relative links, so the run shows them. */
const said = (words) => words.split(/(?<=[.]) |\n/).filter((part) => /relative link|workspace root/i.test(part)).join(" ") || words.slice(0, 300);
/** What the tools promised before: that a moved note's own links are worked out again, or follow. */
const OLD = /recomputed for its new depth|links to and from the moved notes are updated/;

try {
  const deadline = Date.now() + 60_000;
  let up = false;
  while (!up && Date.now() < deadline && worker.exitCode === null) {
    up = await fetch(`${GATEWAY}/.well-known/oauth-protected-resource/mcp`, { signal: AbortSignal.timeout(5_000) }).then((r) => r.ok, () => false);
    if (!up) await new Promise((r) => setTimeout(r, 300));
  }
  if (!up) throw new Error(`the gateway did not start\n${log.slice(-4000)}`);

  check("a call with no sign-in is refused", (await rpc("tools/list", {}, null)).status === 401);
  const hello = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "live", version: "1" } });
  check("the handshake answers", hello.status === 200 && typeof hello.result?.instructions === "string");
  // An assistant is offered six tools; `orient` hands it each move action's description in full.
  for (const [about, tool] of [["move", "move_note"], ["move_many", "move_notes"], ["move_folder", "move_folder"], ["archive", "archive_note"]]) {
    const words = await call("orient", { about });
    check(`${tool} says its own relative links can break`, words.includes(`\`${tool}\``) && /relative links[^.]*usually keep their text/i.test(words) && /can break/.test(words) && /paths from the workspace root/.test(words) && !OLD.test(words), said(words));
  }
  const dry = await call("manage", { action: "move_folder", args: { source: "projects/p", destination: "archive/projects/p", dry_run: true } });
  check("the folder dry run says so too", /a relative link from one of them to a note outside the folder usually keeps its text and can break/.test(dry) && !OLD.test(dry), dry.replaceAll("\n", " ").slice(0, 600));
} catch (error) {
  check("the run finished", false, error.message);
} finally {
  if (failed) console.log(log.slice(-3000));
  server.close();
}
console.log(failed ? `${failed} failed` : "All passed");
process.exit(failed ? 1 : 0);

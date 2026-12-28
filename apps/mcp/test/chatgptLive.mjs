/**
 * The ChatGPT endpoint, answered over HTTP by the real gateway in the real Worker runtime.
 *
 * `chatgptParity.test.mjs` calls the gateway's code inside Node. This starts `wrangler dev` on the gateway as it is in
 * this checkout and asks `/mcp/chatgpt/v2` what ChatGPT asks: the handshake, the tool list, and calls whose answers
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
const ABSENT = /(?<!\w)(?:vault_add_link|vault_list|app_read|app_change|write_note|slack_api|vault_api|calendar_event|google_chat|forward_rule|search_web|draw_visual|pair_device|manage (?:connect|connect_google|area))(?!\w)|(?<!\w)(?:write|manage) \{|(?<!\w)args: \{|(?<!\w)with args \{|with action rows|(?<!\w)pass grep(?!\w)|write action \w+|(?<!\w)share=/g;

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
  const response = await fetch(`${GATEWAY}/mcp/chatgpt/v2`, {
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
    up = await fetch(`${GATEWAY}/.well-known/oauth-protected-resource/mcp/chatgpt/v2`, { signal: AbortSignal.timeout(5_000) }).then((r) => r.ok, () => false);
    if (!up) await new Promise((r) => setTimeout(r, 300));
  }
  if (!up) throw new Error(`the gateway did not start\n${log.slice(-4000)}`);

  check("a call with no sign-in is refused", (await rpc("tools/list", {}, null)).status === 401);
  const hello = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "live", version: "1" } });
  check("the handshake answers, and its instructions name no missing tool", hello.status === 200 && typeof hello.result?.instructions === "string" && !stale(hello.result.instructions).length, stale(hello.result?.instructions).join(", "));
  const tools = (await rpc("tools/list")).result?.tools ?? [];
  const names = new Set(tools.map((t) => t.name));
  check("the tool list answers", names.has("orient") && names.has("vault_share_link") && names.has("connect_app"), `${tools.length} tools`);
  const bad = tools.flatMap((t) => stale(t).filter((name) => !names.has(name)).map((name) => `${t.name} names ${name}`));
  check("no tool's description or fields name a missing tool", tools.length > 0 && !bad.length, bad.join("; "));
  for (const [name, args] of [["orient", {}], ["orient", { about: "pages" }], ["orient", { about: "access" }], ["orient", { about: "search" }], ["orient", { about: "asks" }], ["orient", { about: "send_email" }], ["scope_info", {}], ["create_note", { path: "tex/live.md", content: "# Sample\n" }], ["add_comment", { path: "tex/live.md", quote: "Sample", text: "Look here" }], ["read_note", { path: "tex/live.md" }], ["fetch", { id: "tex/live.md" }], ["list_saved_credentials", {}], ["vault_share_link", { entry: "x", with: "@sam" }], ["vault_view_link", { entry: "x" }], ["list_connected_apps", {}], ["send_google_chat_message", { to: "sam@example.com", text: "sample" }], ["create_calendar_event", { title: "Sample", start: "2027-01-04T10:00:00-05:00" }]]) {
    const { status, result } = await rpc("tools/call", { name, arguments: args });
    const words = result?.content?.map((part) => part.text ?? "").join("\n") ?? "";
    check(`${name}${args.about ? ` about ${args.about}` : ""} answers without naming a missing tool`, status === 200 && words.length > 0 && !stale(words).length, stale(words).join(", ") || words.split("\n")[0].slice(0, 110));
  }
  // The part 3 retest (2026-12-25): website refusals named `action` and `status`, and `fetch` asked for arguments it does not have.
  for (const [name, args, says] of [
    ["publish_website", { draft: "x" }, /call get_website_status first/],
    ["check_website", { inspect: "x" }, /^inspect names a note under website/],
    ["read_website_history", { inspect: "x" }, /needs revision/],
    ["fetch", { id: "calendar:" }, /^fetch takes only an id\..*read_calendar with date/],
    ["fetch", { id: "notes:" }, /use read_notes with paths/],
    ["fetch", { id: "vault:" }, /Nothing saved here yet\./],
  ]) {
    const { result } = await rpc("tools/call", { name, arguments: args });
    const words = result?.structuredContent?.text ?? result?.content?.[0]?.text ?? "";
    check(`${name} ${JSON.stringify(args)} says only what it can do`, says.test(words) && !stale(words).length, words.split("\n")[0].slice(0, 160));
  }
  const lasts = tools.find((t) => t.name === "create_calendar_event")?.inputSchema.properties.duration_minutes.description ?? "";
  check("create_calendar_event names no new_start", lasts.length > 0 && !lasts.includes("new_"), lasts);
  // `set_area` once took a webhook's Authorization value, its signing key and a sign-in code. The value here is made up.
  const fields = Object.keys(tools.find((t) => t.name === "set_area")?.inputSchema.properties ?? {});
  check("set_area takes no webhook or bot_run", fields.includes("bind_bot") && !fields.includes("webhook") && !fields.includes("bot_run"));
  const MADE_UP = "made-up-value-5d1c7e";
  for (const [field, value] of [["webhook", { bot: "sample", address: "https://example.com/hook", header: `Authorization: Bearer ${MADE_UP}` }], ["bot_run", { op: "login-finish", bot: "sample", code: MADE_UP }]]) {
    const { result } = await rpc("tools/call", { name: "set_area", arguments: { [field]: value } });
    const words = JSON.stringify(result ?? "");
    check(`set_area refuses ${field} without repeating its value`, result?.isError === true && words.includes("unknown argument") && !words.includes(MADE_UP));
  }
  const pairing = (await rpc("tools/call", { name: "pair_device", arguments: { code: MADE_UP } })).result;
  check("pair_device is not offered, and a call to it is refused without repeating the code", !names.has("pair_device") && pairing?.isError === true && !JSON.stringify(pairing).includes(MADE_UP));
  await new Promise((r) => setTimeout(r, 1_000));
  check("the gateway's own log has the calls and not the value", log.includes("mcp_call_start") && !log.includes(MADE_UP));
} catch (error) {
  check("the run finished", false, error.message);
} finally {
  if (failed) console.log(log.slice(-3000));
  server.close();
}
console.log(failed ? `${failed} failed` : "All passed");
process.exit(failed ? 1 : 0);

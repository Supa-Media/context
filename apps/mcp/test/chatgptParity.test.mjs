import assert from "node:assert/strict";
import { chatgptOperations, chatgptCoverage } from "../src/mcp/chatgpt/operations.js";
import { chatgptTools, operationSchema } from "../src/mcp/chatgpt/tools.js";
import { directoryTools } from "../src/mcp/directoryTools.js";
import { unsupportedKeywords } from "../src/toolArguments.js";
import { ACTIONS } from "../src/tools/v2/actions.js";
import { toolDefinitions } from "../src/tools/registry.js";
import { readFileSync } from "node:fs";
import { worker, env, accessTokenFor } from "./harness.mjs";

let id = 0;
async function rpc(method, params = {}, token = "priv-token", path = "/mcp/chatgpt/v2") {
  const response = await worker.fetch(new Request(`https://x${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessTokenFor(token)}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  }), env, { waitUntil() {} });
  assert.equal(response.status, 200);
  return (await response.json()).result;
}
const call = (name, args = {}, token) => rpc("tools/call", { name, arguments: args }, token);
const text = r => r?.content?.filter(c => c.type === "text").map(c => c.text).join("\n") ?? "";

for (const [family, actions] of Object.entries(ACTIONS)) {
  for (const action of Object.keys(actions)) {
    const row = chatgptCoverage().find(r => r.capability === `${family}.${action}`);
    assert.ok(row, `Unaccounted existing capability: ${family}.${action}`);
    assert.ok(row.tools.length || row.exclusion, `Neither implemented nor explicitly excluded: ${row.capability}`);
  }
}
assert.deepEqual(chatgptCoverage().filter(r => r.exclusion).map(r => r.capability).sort(), ["manage.run_model", "manage.vault_add", "send.answer_report", "send.api", "send.app"]);
const documented = JSON.parse(readFileSync(new URL("../../../docs/connectors/chatgpt-capabilities.json", import.meta.url), "utf8"));
assert.deepEqual(documented.capabilities, chatgptCoverage());
assert.deepEqual(documented.tool_names, chatgptOperations().map(op => op.name));
for (const original of toolDefinitions().filter(t => t.annotations.readOnlyHint)) {
  assert.ok(chatgptOperations().some(op => op.name === original.name || op.target === original.name), `Unaccounted read capability: ${original.name}`);
}
const definitions = await chatgptTools({ scope: "private", scopes: ["context:read", "context:write", "context:private"], contexts: [] });
assert.ok(definitions.some(t => t.name === "orient"));
const authorityOps = chatgptOperations().filter(op => op.target === "project_authority");
assert.deepEqual(authorityOps.map(op => op.fixed.action), ["chart", "open", "read", "vote", "retry", "configure", "request", "vote", "revise", "withdraw", "owed", "claim"]);
assert.ok(!definitions.some(t => authorityOps.some(op => op.name === t.name)));
const previewTools = await chatgptTools({ scope: "team", scopes: ["context:read", "context:write"], contexts: [] }, { env: { CONTEXT_AUTHORITY_PREVIEW: "on" } });
for (const op of authorityOps) {
  const schema = previewTools.find(t => t.name === op.name)?.inputSchema;
  assert.ok(schema && !schema.properties.action && !schema.properties.chart);
  if (op.fixed.action === "configure") assert.equal(schema.properties.chartJson.type, "string");
}
for (const name of ["save_context", "remember", "create_form", "add_comment", "read_calendar", "send_email", "read_file", "move_folder", "set_visibility"]) {
  assert.ok(definitions.some(t => t.name === name), name);
}
for (const t of definitions) {
  assert.equal(t.inputSchema.additionalProperties, false, t.name);
  for (const flag of ["readOnlyHint", "destructiveHint", "openWorldHint"]) assert.equal(typeof t.annotations[flag], "boolean", `${t.name}.${flag}`);
  assert.ok(!["write", "manage", "send", "app_read", "app_change", "slack_api", "vault_api"].includes(t.name));
}
// The ChatGPT build does not offer the form that collects logins, keys or cards.
assert.equal(definitions.some(t => t.name === "vault_add_link"), false, "vault_add_link must not be offered to ChatGPT");
// Descriptions must not point ChatGPT at tools or steps it does not have.
for (const t of definitions) assert.doesNotMatch(JSON.stringify(t), /browse download|\bvault_list\b/, `${t.name} names an unavailable step`);
assert.equal(definitions.find(t => t.name === "pair_device")?.annotations.destructiveHint, true, "pair_device.destructiveHint");
const listing = await rpc("tools/list");
assert.ok(listing.tools.some(t => t.name === "orient"));
assert.equal((await rpc("tools/list", {}, "priv-token", "/mcp/chatgpt")).tools.length, 10, "Claude's frozen contract changed");
assert.deepEqual((await rpc("tools/list", {}, "priv-token", "/mcp")).tools.map(t => t.name).sort(), ["fetch", "manage", "orient", "search", "send", "write"]);
const orientation = await call("orient");
assert.ok(!orientation.isError, text(orientation));
assert.match(text(orientation), /Workspaces|Folders/);
assert.match(text(orientation), /orient_mark:/);
assert.ok(!text(orientation).includes("Six tools:"));
const manual = text(await call("orient", { about: "tools" }));
assert.match(manual, /save_context/);
assert.ok(!manual.includes("### send\n"));
assert.ok(!manual.includes("args: object"));
assert.ok(!text(await call("orient", { about: "website" })).includes("use manage `website`"));
assert.ok(!text(await call("orient", { about: "access" })).includes("share=anyone"));
assert.equal((await call("create_note", { path: "tex/parity.md", content: "# Parity note" })).isError, undefined);
const fetched = await call("fetch", { id: "tex/parity.md" });
assert.ok(!fetched.isError, text(fetched));
assert.match(text(fetched), /Parity note/);
assert.equal((await call("create_note", { path: "inbox/parity.md", content: "# Parity note" })).isError, undefined);
const scopedSearch = await call("search", { query: "Parity", prefix: "tex" });
assert.ok(scopedSearch.structuredContent.results.some(r => r.id.endsWith("tex/parity.md")));
assert.ok(scopedSearch.structuredContent.results.every(r => !r.id.endsWith("inbox/parity.md")));
assert.equal((await call("remember", { fact: "The parity sample ships on Friday.", kind: "stated", note: "tex/parity.md" })).isError, undefined);
assert.equal((await call("add_comment", { path: "tex/parity.md", quote: "Parity note", text: "Review comment" })).isError, undefined);
assert.equal((await call("create_form", { path: "inbox/parity-form.md", fields: [{ name: "answer", type: "line", max: 80 }] })).isError, undefined);
const savedMany = await call("save_notes", { notes: [{ path: "inbox/parity-bulk.md", content: "# Bulk sample" }] });
assert.ok(!savedMany.isError, text(savedMany));
assert.equal((await call("save_context", { platform: "chatgpt", content: "The user requested saving the sample decision.", title: "Parity summary" })).isError, undefined);
assert.equal((await call("create_note", { path: "tex/parity.md", content: "overwrite" })).isError, true);
assert.equal((await call("create_note", { path: "inbox/readonly.md", content: "no" }, "readonly-token")).isError, true);
assert.equal((await call("fetch", { id: "1-projects/secret-thing/status.md" }, "team-token")).isError, true);
assert.equal((await call("fetch", { id: "@no-access/index.md" })).isError, true);
assert.equal((await call("fetch", { id: "apps:slack", args: { tool: "delete", arguments: {} } })).isError, true);
assert.equal((await call("list_saved_credentials", { fetch: { url: "https://example.com" } })).isError, true);
assert.equal((await call("list_connected_apps", { app: "slack", tool: "write" })).isError, true);
assert.equal((await call("check_website", { action: "publish" })).isError, true);
assert.equal((await call("post_slack_message", { channel: "#sample", text: "sample", method: "admin.users.remove" })).isError, true);
assert.equal((await call("save_context", { platform: "chatgpt", content: "Decision summary", history: "raw transcript" })).isError, true);
assert.match(text(await call("report_problem", { message: "The tool failed.", share_texts: true })), /unknown argument "?share_texts/);
for (const name of ["write", "manage", "send", "app_change", "vault_list"]) assert.equal((await call(name, {})).isError, true);
assert.equal((await call("update_note", { path: "tex/parity.md", content: "bad", expected_etag: "stale" })).isError, true);
const metadata = await worker.fetch(new Request("https://x/.well-known/oauth-protected-resource/mcp/chatgpt/v2"), env, { waitUntil() {} });
assert.equal((await metadata.json()).resource, "https://x/mcp/chatgpt/v2");
const hostile = await worker.fetch(new Request("https://x/mcp/chatgpt/v2", { method: "POST", headers: { Origin: "https://evil.example" }, body: "{}" }), env, { waitUntil() {} });
assert.equal(hostile.status, 403);
const unauthenticated = await worker.fetch(new Request("https://x/mcp/chatgpt/v2", { method: "POST", body: "{}" }), env, { waitUntil() {} });
assert.equal(unauthenticated.status, 401);
assert.match(unauthenticated.headers.get("WWW-Authenticate"), /oauth-protected-resource\/mcp\/chatgpt\/v2/);
assert.ok(chatgptOperations().length > 50);

/*
  WHAT THESE ENDPOINTS ADVERTISE IS WHAT THE VALIDATOR ENFORCES.

  `toolArguments.js` keeps `unsupportedKeywords` so that a schema cannot
  advertise a constraint nothing enforces, and the census
  (`test/toolArguments/census.test.mjs`) holds it against every advertised tool.
  It held it against `advertised` and `v2Advertised` only. Both connector
  endpoints build schemas of their own — `operationSchema` here, `directoryTools`
  there — and `save_context`'s overridden `content` carried `minLength: 1` and
  `maxLength: 12000`, which the validator did not know and silently ignored, so
  a 200,000-character save passed a schema that said 12,000. These endpoints are
  scanned by connector reviewers who read exactly this output, which is why the
  sweep belongs on them too and not only on the ordinary tool list.
*/
for (const op of chatgptOperations()) {
  assert.deepEqual(unsupportedKeywords(operationSchema(op)), [], `${op.name} advertises a keyword the validator ignores`);
}
for (const tool of directoryTools({ scope: "private", scopes: ["context:read", "context:write", "context:private"], contexts: [] })) {
  assert.deepEqual(unsupportedKeywords(tool.inputSchema), [], `${tool.name} advertises a keyword the validator ignores`);
}
// And the one bound that was ignored is enforced on the live endpoint, both ways.
assert.equal((await call("save_context", { platform: "chatgpt", content: "x".repeat(12001) })).isError, true);
assert.equal((await call("save_context", { platform: "chatgpt", content: "" })).isError, true);

console.log("PASS ChatGPT capability census, real orientation, frozen Claude contract, schemas and authority gates");

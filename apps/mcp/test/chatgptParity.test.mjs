import assert from "node:assert/strict";
import { chatgptOperations, chatgptCoverage } from "../src/mcp/chatgpt/operations.js";
import { chatgptTools, operationSchema } from "../src/mcp/chatgpt/tools.js";
import { directoryTools } from "../src/mcp/directoryTools.js";
import { unsupportedKeywords } from "../src/toolArguments.js";
import { answerInChatgptNames, inChatgptNames, REFUSAL_WORDS } from "../src/mcp/chatgpt/names.js";
import { ACTIONS } from "../src/tools/v2/actions.js";
import { toolAppRead } from "../src/tools/apps.js";
import { toolConnectApp } from "../src/tools/connectors.js";
import { toolListComments } from "../src/tools/commentsList.js";
import { mailFooter } from "../src/mail/footer.js";
import { explicitOrientation } from "../src/mcp/chatgpt/orientation.js";
import { toolError } from "../src/tools/results.js";
import { toolVaultShareLink, toolVaultViewLink } from "../src/tools/vault.js";
import { toolDefinitions } from "../src/tools/registry.js";
import { readdirSync, readFileSync } from "node:fs";
import { worker, env, accessTokenFor, objects, storedText } from "./harness.mjs";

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
/*
  NOTHING CHATGPT IS SENT MAY NAME A TOOL IT DOES NOT HAVE.

  OpenAI's review refused v1.1.1 for two such names (2026-12-16). This looked only for those two, so `vault_share_link`
  went on naming `vault_add_link`. The names now come from the lists themselves: every tool any client is offered and
  every action's own tool, less the operations here. `write`, `manage` and `send` are also plain English, so they count
  only where they are used as calls ("manage connect_google", "with write").
*/
const offeredHere = new Set(chatgptOperations().map(op => op.name));
const sixTools = (await rpc("tools/list", {}, "priv-token", "/mcp")).tools.map(t => t.name);
const everyTool = new Set([...toolDefinitions().map(t => t.name), ...sixTools, ...Object.values(ACTIONS).flatMap(actions => Object.values(actions).map(a => a.tool))].filter(Boolean));
const unavailable = [...everyTool].filter(name => !offeredHere.has(name));
const families = Object.keys(ACTIONS);
const wholeNames = new RegExp(`(?<!\\w)(?:${unavailable.filter(name => !families.includes(name)).join("|")})(?!\\w)`, "g");
const familyCalls = new RegExp([
  ...families.map(family => `(?<!\\w)\`?${family}\`? (?:with )?(?:action )?\`?(?:${Object.keys(ACTIONS[family]).filter(action => family === "manage" || action.includes("_")).join("|")})(?!\\w)`),
  `(?<!\\w)(?:${families.join("|")}) action(?!\\w)`, `(?<!\\w)with (?:${families.join("|")})(?!\\w)`, "browse download",
  // The six tools as calls: `fetch` is offered here too, but takes an id and no args.
  "(?<!\\w)(?:write|manage|send|search) \\{", "(?<!\\w)fetch \\{(?! id: \"[^\"\\n]*\" \\})", "write_note's", "(?<!\\w)share=", "(?<!\\w)args: \\{",
].join("|"), "g");
const staleNames = value => { const words = typeof value === "string" ? value : JSON.stringify(value); return [...words.matchAll(wholeNames), ...words.matchAll(familyCalls)].map(m => m[0]); };
for (const name of ["vault_add_link", "vault_list", "app_read", "write_note", "google_chat", "calendar_event"]) assert.ok(unavailable.includes(name), `${name} is not offered to ChatGPT, so the sweep must look for it`);
// The sweep itself: it sees the wording OpenAI refused and the same fault since, and leaves plain English alone.
for (const stale of ["(vault_add_link with context set to it)", "Pass an id from vault_list.", "app_read with no app lists the apps", "the link from manage connect_google", "change them with write, or", 'answer with write { action: "comment", args: … }', 'fetch { id: "a.md", args: { mail: "new" } }', "read only the mail with fetch { args: { mail: true } }", "mail is sent with write action mail", "Pass share=anyone"]) assert.ok(staleNames(stale).length, stale);
for (const fine of ["read_google_chat", "never write the email out", "send an email", "a connected app", 'fetch { id: "comments:" }', "reply_to_comment { path, thread, text }"]) assert.deepEqual(staleNames(fine), [], fine);
// Every operation, those behind the authority preview included, and what the live endpoint lists.
const allTools = await chatgptTools({ scope: "private", scopes: ["context:read", "context:write", "context:private"], contexts: [] }, { env: { CONTEXT_AUTHORITY_PREVIEW: "on" } });
assert.deepEqual(allTools.map(t => t.name).sort(), [...offeredHere].sort());
const { tools: listed, instructions } = { ...(await rpc("tools/list")), ...(await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "parity", version: "1" } })) };
assert.equal(typeof instructions, "string");
assert.deepEqual(staleNames(instructions), [], "the server instructions");
assert.deepEqual([...allTools, ...listed].flatMap(t => staleNames(t).map(name => `${t.name}: ${name}`)), []);
assert.equal(definitions.find(t => t.name === "pair_device")?.annotations.destructiveHint, true, "pair_device.destructiveHint");
const listing = await rpc("tools/list");
assert.ok(listing.tools.some(t => t.name === "orient"));
assert.equal((await rpc("tools/list", {}, "priv-token", "/mcp/chatgpt")).tools.length, 10, "Claude's frozen contract changed");
assert.deepEqual((await rpc("tools/list", {}, "priv-token", "/mcp")).tools.map(t => t.name).sort(), ["fetch", "manage", "orient", "search", "send", "write"]);
/*
  NO FIELD CHATGPT CAN FILL TAKES A SECRET.

  OpenAI asked for no path that collects them, and `set_area` still took a webhook's Authorization value, its signing key
  and a Claude sign-in code (Bug Basher's QA, 2026-12-24). Every field of every tool is read, nested ones too, by its name
  and by what it says; a yes or no holds no secret. A new one fails here until it is removed, or read and listed below with why it is not a secret.
*/
const SECRET_NAME = /^(header|headers|authorization|auth|bearer|login|secret|secrets|password|passwd|passphrase|passcode|token|tokens|key|keys|signing|credential|credentials|code|otp|pin|cvv|cvc|card|confirm|webhook)$/;
const SECRET_WORDS = /passwords?\b|passphrase|passcode|\bsecrets?\b|(?:api|signing|private|access) (?:key|token)|authorization|\bbearer\b|(?:sign-in|one-time|pairing|verification) code|\bcode (?:they|claude|the person)|card number|security code/i;
const secretFields = (schema, path) => [
  ...Object.entries(schema?.properties ?? {}).flatMap(([name, field]) => {
    const words = name.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().split("_");
    const here = `${path}.${name}`;
    return [...(field.type !== "boolean" && (words.some(word => SECRET_NAME.test(word)) || SECRET_WORDS.test(field.description ?? "")) ? [here] : []), ...secretFields(field, here)];
  }),
  ...(schema?.items ? secretFields(schema.items, `${path}[]`) : []),
];
const NOT_A_SECRET = [
  "manage_members.confirm", // the code this same tool answered, passed back after the owner's yes
  "pair_device.code", // the pairing code this session's own computer printed; asked about in the review of set_area
  "set_area.test_webhook", // a bot's name
  "vote_position_review.key", // a label the caller makes up, so a retry is not a second vote
];
const setAreaElsewhere = toolDefinitions().find(t => t.name === "set_area").inputSchema;
for (const field of ["webhook", "webhook.header", "webhook.signing_key", "bot_run.code", "bot_run.loginId"]) assert.ok(secretFields(setAreaElsewhere, "set_area").includes(`set_area.${field}`), `${field}: other clients keep it, and the sweep sees it`);
for (const [name, field] of [["apiKey", {}], ["card_number", {}], ["value", { description: "The person's password." }]]) assert.deepEqual(secretFields({ properties: { a: { type: "array", items: { properties: { [name]: field } } } } }, "sample"), [`sample.a[].${name}`]);
assert.deepEqual([...new Set([...allTools, ...listed].flatMap(t => secretFields(t.inputSchema, t.name)))].sort(), NOT_A_SECRET);
const REMOVED_WORDS = /bot_run|signing_key|header_from_shell|webhook[.:]\s*[{a-z_]*(?:bot|address|header)|\bwebhook, test_webhook|login-(?:start|finish)/;
assert.match(JSON.stringify(setAreaElsewhere), REMOVED_WORDS);
for (const t of [...allTools, ...listed]) assert.doesNotMatch(JSON.stringify(t), REMOVED_WORDS, t.name);
const setArea = listed.find(t => t.name === "set_area").inputSchema.properties;
assert.deepEqual(Object.keys(setAreaElsewhere.properties).filter(name => !Object.hasOwn(setArea, name)), ["webhook", "bot_run"], "the rest of set_area stays");
// A call that still sends one is refused before anything runs: its value is in no answer, log line, request or stored note.
const MADE_UP = "made-up-value-5d1c7e";
const seen = [];
const real = { fetch: globalThis.fetch, ...Object.fromEntries(["log", "info", "warn", "error", "debug"].map(level => [level, console[level]])) };
for (const level of ["log", "info", "warn", "error", "debug"]) console[level] = (...said) => { seen.push(said.map(each => typeof each === "string" ? each : JSON.stringify(each)).join(" ")); };
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  seen.push(`fetch ${request.url} ${JSON.stringify([...request.headers])} ${await request.text()}`);
  return real.fetch(input, init);
};
const refusals = [];
try {
  for (const args of [
    { webhook: { bot: "sample", address: "https://example.com/hook", header: `Authorization: Bearer ${MADE_UP}` } },
    { webhook: { bot: "sample", address: "https://example.com/hook", signing_key: MADE_UP } },
    { webhook: MADE_UP },
    { bot_run: { op: "login-finish", bot: "sample", loginId: "sample", code: MADE_UP } },
    { bot_run: { op: "key", bot: "sample", key: MADE_UP } },
    { area: "areas/sample", create: true, bot: { name: "sample", webhook: { header: MADE_UP } } },
  ]) refusals.push([args, await call("set_area", args)]);
  await new Promise(done => setTimeout(done, 50)); // the counts a call reports after its answer
} finally {
  globalThis.fetch = real.fetch;
  for (const level of ["log", "info", "warn", "error", "debug"]) console[level] = real[level];
}
for (const [args, refused] of refusals) {
  assert.equal(refused.isError, true, JSON.stringify(args));
  assert.match(text(refused), /^unknown argument "(?:webhook|bot_run|bot\.webhook)"; permitted here: /);
  assert.ok(!JSON.stringify(refused).includes(MADE_UP), text(refused));
}
assert.ok(seen.some(line => line.startsWith("fetch ")) && seen.some(line => line.includes("mcp_call_start")), "the watch saw no request or no log line, so it proves nothing");
assert.ok(!seen.join("\n").includes(MADE_UP), "a refused value was logged or sent on");
const stored = () => [...objects.keys()].map(key => storedText(key) ?? "").join("\n");
assert.ok(!stored().includes(MADE_UP), "a refused value was stored");
assert.equal((await call("create_note", { path: "tex/kept.md", content: "# Kept sample" })).isError, undefined);
assert.ok(stored().includes("Kept sample"), "the look at stored notes sees none, so it proves nothing");
// What set_area and the bot guide still answer names neither argument.
for (const [name, args, says] of [
  ["set_area", { area: "areas/sample" }, /pass owner, delegate, modes, approvals, metric, bot, test_webhook, bind_bot/],
  ["orient", { about: "bots" }, /done by the person in the Context app/],
  ["orient", { about: "set_area" }, /Input schema/],
]) {
  const answer = text(await call(name, args));
  assert.match(answer, says, name);
  assert.doesNotMatch(answer, REMOVED_WORDS, name);
}
/*
  WHAT A CALL ANSWERS IS SENT TO CHATGPT TOO.

  Refusals and a few fixed answers are shared with every other client, and named its tools: an empty vault offered
  `vault_add_link`, a held calendar change said to call `calendar_event` again. Live calls first, then the vault's own
  handlers past what this harness can reach, then a refusal's quoted text, which is a person's and is never reworded.
*/
for (const [name, args] of [["list_saved_credentials", {}], ["vault_share_link", { entry: "x", with: "@sam" }], ["vault_view_link", { entry: "x" }], ["send_google_chat_message", { to: "sam@example.com", text: "sample" }], ["create_calendar_event", { title: "Sample", start: "2027-01-04T10:00:00-05:00" }]]) {
  const answer = text(await call(name, args));
  assert.ok(answer, name);
  assert.deepEqual(staleNames(answer), [], `${name} answered: ${answer}`);
}
const asChatgpt = (name, result) => text(answerInChatgptNames(chatgptOperations().find(op => op.name === name), result, offeredHere));
const vaultStore = { vaultLinks: { request: async () => null }, actor: { workspaceKind: "shared", workspaceId: "ws_sample" } };
const entry = "a".repeat(32);
for (const [name, run, store, args] of [
  ["vault_share_link", toolVaultShareLink, { ...vaultStore, actor: { workspaceKind: "personal" } }, {}],
  ["vault_share_link", toolVaultShareLink, vaultStore, { entry: "?" }],
  ["vault_share_link", toolVaultShareLink, vaultStore, { entry, with: "@sam" }],
  ["vault_view_link", toolVaultViewLink, vaultStore, { entry: "?" }],
  ["vault_view_link", toolVaultViewLink, vaultStore, { entry }],
  ["list_connected_apps", toolAppRead, { connectors: { apps: async () => [{ app: "slack", name: "Slack", via: "api", state: "not_connected", about: "Team chat." }, { app: "linear", name: "Linear", state: "reconnect", about: "Issues." }] } }, {}],
]) {
  const raw = await run(store, args);
  assert.ok(staleNames(text(raw)).length, `${name}: other clients keep their own names`);
  assert.deepEqual(staleNames(asChatgpt(name, raw)), [], asChatgpt(name, raw));
}
assert.equal(
  asChatgpt("connect_app", await toolConnectApp({ connectors: { request: async () => ({ reason: "unknown_provider" }) } }, { app: "trello" })),
  "trello isn't an app Context connects. list_connected_apps lists the ones it does; use the browser for anything else.",
);
assert.match(asChatgpt("list_connected_apps", await toolAppRead({ connectors: { apps: async () => [{ app: "slack", name: "Slack", via: "api", state: "connected", account: "Sample", about: "Team chat." }] } }, {})), /- Slack \(app slack\): connected as Sample\. Team chat\.\nAn app listed here but not connected/);
for (const [name, target] of [["edit_calendar_event", "calendar_event"], ["send_google_chat_message", "google_chat"], ["start_mail_forwarding", "forward_rule"]]) {
  assert.equal(asChatgpt(name, toolError(`Once they have, call ${target} again with exactly the same arguments.`)), `Once they have, call ${name} again with exactly the same arguments.`);
}
assert.equal(asChatgpt("update_note", toolError("comment first, then write_note again for that\n\nOur vault_list notes")), "comment first, then create_note or update_note again for that\n\nOur vault_list notes");
assert.equal(asChatgpt("read_note", toolError("no note at docs/write_note.md")), "no note at docs/write_note.md");
assert.equal(asChatgpt("read_note", { content: [{ type: "text", text: "# Our vault_list notes" }] }), "# Our vault_list notes");
/*
  A REFUSAL NEVER CHANGES A PERSON'S OWN WORDS.

  One that names the path to use instead is acted on: rewording the path had ChatGPT save the note under a wrong name.
  Only Context's own sentences are reworded, each still in the source as it is listed.
*/
for (const title of ["manage connections", "Draft vault_list ideas", "write_note", "fetch apps: and manage area { ideas }"]) {
  const refused = await call("create_note", { path: `projects/${title}.md`, content: "# Sample" });
  assert.equal(refused.isError, true, title);
  assert.ok(text(refused).includes(`so use 1-projects/${title}.md instead of making projects.`), text(refused));
}
const slackWords = "Please use write_note, not vault_list";
const slackAsk = await call("post_slack_message", { channel: "#sample", text: slackWords });
assert.equal(slackAsk.isError, true);
assert.ok(text(slackAsk).includes(`"${slackWords}"`), text(slackAsk));
assert.equal((await call("create_note", { path: "tex/quoted.md", content: "# Sample" })).isError, undefined);
const misquoted = await call("add_comment", { path: "tex/quoted.md", quote: "our write_note text", text: "Sample" });
assert.equal(misquoted.isError, true);
assert.ok(text(misquoted).includes('"our write_note text" does not appear'), text(misquoted));
// Refusals a first try can meet, each naming only what ChatGPT has.
for (const [name, args, says] of [
  ["create_note", { path: "tex/quoted.md", content: "again" }, /save it with update_note — or/],
  ["join_note_mail", { path: "tex/quoted.md", join: "sample", device: "a".repeat(32) }, /with pair_device first/],
  ["set_area", { bind_bot: "nobody-sample" }, /Make it first with set_area \{ bot/],
  ["send_google_chat_message", { space: "", text: "sample" }, /Call list_google_chat_spaces to list them/],
]) {
  const refused = await call(name, args);
  assert.equal(refused.isError, true, name);
  assert.match(text(refused), says, name);
  assert.deepEqual(staleNames(text(refused)), [], text(refused));
}
const sourceWords = [new URL("../src/", import.meta.url), new URL("../../../packages/shared/src/texContract/", import.meta.url)]
  .flatMap(root => readdirSync(root, { recursive: true }).filter(file => /\.c?js$/.test(file) && !file.startsWith("mcp/chatgpt/")).map(file => readFileSync(new URL(file, root), "utf8")))
  .join("\n").replace(/["`]\s*\+\s*["`]/g, "").replaceAll('\\"', '"');
for (const words of REFUSAL_WORDS) {
  assert.ok(sourceWords.includes(words), `no refusal says this any more: ${words}`);
  assert.deepEqual(staleNames(inChatgptNames(words)).filter(name => !["calendar_event", "google_chat", "forward_rule"].includes(name)), [], words);
}
/*
  ORDINARY ANSWERS NAME WHAT TO CALL NEXT.

  Each of these worked, and told ChatGPT to reply or send mail with `write { action: … }` (found after #1732, whose sweep
  never made the calls). The person's words around them name the same tools on purpose, and must come back as written.
*/
const ownWords = 'My write { action: "mail" } and fetch { args: { mail: "new" } } ideas, share=anyone';
const NOTED = "tex/commented.md";
const answered = async (name, args) => { const result = await call(name, args); assert.ok(!result.isError, `${name}: ${text(result)}`); return result; };
const etagIn = (result) => /^etag: (.+)$/m.exec(text(result))[1];
/** Context's own lines above a note's text, and the text. */
const parts = (read) => { const at = read.indexOf("\n\n"); return [read.slice(0, at), read.slice(at)]; };
await answered("create_note", { path: NOTED, content: `# Sample\n\n${ownWords}\n` });
await answered("add_comment", { path: NOTED, quote: "Sample", text: ownWords });
const joined = text(await answered("join_note_mail", { path: NOTED, join: "sample" }));
assert.deepEqual(staleNames(joined), [], joined);
const mailbox = /mailbox: (\S+)/.exec(joined)[1];
assert.ok(joined.includes(`Read new mail: read_note { path: "${NOTED}", mail: true, mailbox: "${mailbox}" }. Send: send_note_mail { path: "${NOTED}", text, to, mailbox: "${mailbox}" }`), joined);
await answered("send_note_mail", { path: NOTED, text: ownWords, mailbox });
const rejoined = text(await answered("join_note_mail", { path: NOTED, join: "sample", mailbox }));
assert.deepEqual(staleNames(rejoined), [], rejoined);
for (const [name, args] of [["read_note", { path: NOTED }], ["fetch", { id: NOTED }], ["read_notes", { paths: [NOTED] }]]) {
  const result = await answered(name, args);
  const read = result.structuredContent?.text ?? text(result);
  const header = name === "read_notes" ? read.split("\n").filter(line => /^(comments|mail): /.test(line)).join("\n") : parts(read)[0];
  assert.match(header, /^comments: .*; answer with reply_to_comment \{ path, thread, text \} or resolve_comment \{ path, thread \}$/m, name);
  assert.match(header, /^mail: 1 message between sample; read only the mail with read_note and mail: true, join with join_note_mail and join: "name"$/m, name);
  assert.deepEqual(staleNames(header), [], `${name}: ${header}`);
  assert.equal(read.split(ownWords).length, 4, `${name}: the note, its comment and its mail keep their words`);
}
const saved = text(await answered("update_note", { path: NOTED, content: `# Sample\n\n${ownWords} again\n`, expected_etag: etagIn(await call("read_note", { path: NOTED })) }));
assert.match(saved, /left out the note's mail, so it was kept at the end; mail is sent with send_note_mail, never rewritten/);
assert.deepEqual(staleNames(saved), [], saved);
const surface = text(await answered("scope_info"));
assert.match(surface, /## Forms and links\nUse create_form/);
assert.deepEqual(staleNames(surface), [], surface);
assert.match(text(await answered("scope_info", { path: NOTED })), /## Path inspection\npath: tex\/commented\.md/);
// A sheet's cell comment, left by another client: ChatGPT cannot comment on a cell, but reads the sheet.
const SHEET = "tex/sheet.csv";
const sixTool = (args) => rpc("tools/call", { name: "write", arguments: args }, "priv-token", "/mcp");
for (const args of [{ path: SHEET, content: "name:text,done:text\nAda,no\n" }, { path: SHEET, action: "comment", args: { action: "add", row: 1, column: "done", text: ownWords } }]) {
  const result = await sixTool(args);
  assert.ok(!result.isError, text(result));
}
const cells = text(await answered("read_sheet", { path: SHEET }));
assert.match(cells, /^cell comments: 1 open .*, words: read_sheet and comments: true$/m);
assert.deepEqual(staleNames(cells), [], cells);
const { next } = explicitOrientation();
const lost = await mailFooter("mb_gone", { store: { explicitToolContract: { next }, mail: { get: async () => null } } });
assert.match(lost, /join a note's mail with join_note_mail$/);
const inbox = { counts: { total: 1, unread: 1 }, items: [{ unread: true, from: "@sam", reason: "mention", at: 0, path: NOTED, noteId: "n1", thread: "k7f2", quote: "Sample", text: ownWords }] };
const commentStore = { actor: { name: "@ada", userId: "u_ada" }, objectComments: { inbox: async () => inbox } };
const commentList = text(await toolListComments({ ...commentStore, explicitToolContract: { next } }));
assert.ok(commentList.includes(JSON.stringify(ownWords)), commentList);
const replyLine = commentList.split("\n").at(-1);
assert.equal(replyLine, `  reply: reply_to_comment { path: "${NOTED}", thread: "k7f2", text } · resolve: resolve_comment { path: "${NOTED}", thread: "k7f2" }`);
assert.deepEqual(staleNames(replyLine), []);
assert.match(text(await toolListComments(commentStore)), /reply: write \{ action: "comment"/, "other clients keep their own names");
const orientation = await call("orient");
assert.deepEqual(staleNames(text(orientation)), [], "orient");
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
const memberForm = await call("create_form", { path: "inbox/parity-member-form.md", submit: "member", fields: [{ name: "answer", type: "line", max: 80 }] });
assert.match(text(memberForm), /publish it: create_link with mode=collect on this note\. Without one/);
assert.deepEqual(staleNames(text(memberForm)), [], text(memberForm));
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

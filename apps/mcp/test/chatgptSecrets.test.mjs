import assert from "node:assert/strict";
import { chatgptTools } from "../src/mcp/chatgpt/tools.js";
import { toolDefinitions } from "../src/tools/registry.js";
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
// Every operation, those behind the authority preview included, and what the live endpoint lists.
const allTools = await chatgptTools({ scope: "private", scopes: ["context:read", "context:write", "context:private"], contexts: [] }, { env: { CONTEXT_AUTHORITY_PREVIEW: "on" } });
const listed = (await rpc("tools/list")).tools;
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
  "set_area.test_webhook", // a bot's name
  "vote_position_review.key", // a label the caller makes up, so a retry is not a second vote
];
const setAreaElsewhere = toolDefinitions().find(t => t.name === "set_area").inputSchema;
for (const field of ["webhook", "webhook.header", "webhook.signing_key", "bot_run.code", "bot_run.loginId"]) assert.ok(secretFields(setAreaElsewhere, "set_area").includes(`set_area.${field}`), `${field}: other clients keep it, and the sweep sees it`);
assert.deepEqual(secretFields(toolDefinitions().find(t => t.name === "pair_device").inputSchema, "pair_device"), ["pair_device.code"], "other clients keep pair_device, and the sweep sees its code");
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
let pairing;
try {
  for (const args of [
    { webhook: { bot: "sample", address: "https://example.com/hook", header: `Authorization: Bearer ${MADE_UP}` } },
    { webhook: { bot: "sample", address: "https://example.com/hook", signing_key: MADE_UP } },
    { webhook: MADE_UP },
    { bot_run: { op: "login-finish", bot: "sample", loginId: "sample", code: MADE_UP } },
    { bot_run: { op: "key", bot: "sample", key: MADE_UP } },
    { area: "2-areas/sample", create: true, bot: { name: "sample", webhook: { header: MADE_UP } } },
  ]) refusals.push([args, await call("set_area", args)]);
  pairing = await call("pair_device", { code: MADE_UP });
  await new Promise(done => setTimeout(done, 50)); // the counts a call reports after its answer
} finally {
  globalThis.fetch = real.fetch;
  for (const level of ["log", "info", "warn", "error", "debug"]) console[level] = real[level];
}
// Nor does it approve a computer: the code it took lets another device in (Steve Jobs, 2026-12-25).
assert.ok(![...allTools, ...listed].some(t => t.name === "pair_device"), "pair_device must not be offered to ChatGPT");
assert.equal(pairing.isError, true);
assert.match(text(pairing), /^Tool unavailable on this endpoint/);
assert.ok(!JSON.stringify(pairing).includes(MADE_UP), text(pairing));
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
  ["set_area", { area: "2-areas/sample" }, /pass owner, delegate, modes, approvals, metric, bot, test_webhook, bind_bot/],
  ["orient", { about: "bots" }, /done by the person in the Context app/],
  ["orient", { about: "set_area" }, /Input schema/],
]) {
  const answer = text(await call(name, args));
  assert.match(answer, says, name);
  assert.doesNotMatch(answer, REMOVED_WORDS, name);
}

console.log("PASS no ChatGPT field takes a secret, and a sent one is refused unseen");

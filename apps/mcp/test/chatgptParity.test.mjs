import assert from "node:assert/strict";
import { chatgptOperations, chatgptCoverage } from "../src/mcp/chatgpt/operations.js";
import { chatgptTools, operationSchema } from "../src/mcp/chatgpt/tools.js";
import { directoryTools } from "../src/mcp/directoryTools.js";
import { unsupportedKeywords } from "../src/toolArguments.js";
import { answerInChatgptNames, ANSWER_WORDS, fetchedInChatgptNames, inChatgptNames, OPERATION_WORDS, REFUSAL_WORDS } from "../src/mcp/chatgpt/names.js";
import { systemFoldersSection } from "../src/orient/systemFolders.js";
import { toolSiteAction } from "../src/tools/notes/site.js";
import { toolReadEmail } from "../src/tools/emailRead.js";
import { ACTIONS } from "../src/tools/v2/actions.js";
import { toolAppRead } from "../src/tools/apps.js";
import { toolConnectApp } from "../src/tools/connectors.js";
import { toolListComments } from "../src/tools/commentsList.js";
import { mailFooter } from "../src/mail/footer.js";
import { explicitOrientation, explicitWords } from "../src/mcp/chatgpt/orientation.js";
import { invitationsSection } from "../src/orient/invitations.js";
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
assert.deepEqual(chatgptCoverage().filter(r => r.exclusion).map(r => r.capability).sort(), ["manage.flags", "manage.pair_device", "manage.run_model", "manage.vault_add", "send.answer_report", "send.api", "send.app"]);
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
  "(?<!\\w)(?:write|manage|send|search) \\{", "(?<!\\w)fetch \\{(?! id: \"[^\"\\n]*\" \\})", "write_note's", "(?<!\\w)share=", "(?<!\\w)args:? \\{",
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
const listing = await rpc("tools/list");
assert.ok(listing.tools.some(t => t.name === "orient"));
assert.equal((await rpc("tools/list", {}, "priv-token", "/mcp/chatgpt")).tools.length, 10, "Claude's frozen contract changed");
assert.deepEqual((await rpc("tools/list", {}, "priv-token", "/mcp")).tools.map(t => t.name).sort(), ["fetch", "manage", "orient", "search", "send", "write"]);
/*
  NOR AN OPTION THE TOOL DOES NOT TAKE, NOR A TOOL THIS CONNECTION IS NOT OFFERED.

  The third round of the same fault (final QA, 2026-12-24): the tool was there and the option was not. `orient` said
  "search with args { grep: true }", and trying it answered: unknown argument "args". So each option our words give a tool
  is looked up in the fields that tool lists, and it all runs for a private connection and for a team one, which is offered
  fewer tools: `create_link` was named to connections that do not have it.
*/
const fieldNames = schema => [...Object.entries(schema?.properties ?? {}).flatMap(([name, field]) => [name, ...fieldNames(field)]), ...(schema?.items ? fieldNames(schema.items) : [])];
/** The text between `open` and its closing brace, or to the end when it is cut short. */
const braced = (words, open) => { let depth = 0; for (let at = open; at < words.length; at += 1) { if (words[at] === "{") depth += 1; if (words[at] === "}" && --depth === 0) return words.slice(open + 1, at); } return words.slice(open + 1); };
/** The names at the top level of `a: 1, b, c: { d: 2 }`. */
const topKeys = inner => { let depth = 0, quoted = false, part = ""; const parts = []; for (const char of inner) { if (char === '"') quoted = !quoted; if (!quoted && "{[".includes(char)) depth += 1; if (!quoted && "}]".includes(char)) depth -= 1; if (char === "," && !depth && !quoted) { parts.push(part); part = ""; } else part += char; } return [...parts, part].map(each => /^\s*([a-z_]+)\s*(?::|$)/i.exec(each)?.[1]).filter(Boolean); };
const OPTION = /(?<![\w"-])([a-z_]+): (?=true\b|false\b|["[{<])|(?<!\w)(args)(?= ?[{(])|\(see ([a-z_]+)\)/g;
/** Every argument any client's tools take. In a tool's own description only these count: "all must hold: [{ … }]" is English. */
const ARGUMENTS = new Set(["args", "email", ...toolDefinitions().flatMap(t => fieldNames(t.inputSchema))]);
/** Its own words about another call: the note is written with `images` once they are uploaded. */
const ABOUT_ANOTHER_CALL = new Set(["prepare_image_upload: images"]);
/** What ChatGPT's `fetch` refuses by name alone: a day's calendar needs a date, which it has no field for. */
const UNFETCHABLE = new Set(["fetch calendar:"]);
/**
 * Options named without the `key: value` spelling, which the fourth round of the same fault used (Bug Basher's retest,
 * 2026-12-25): "update_note's section or edits", "Required unless comment or edits is passed", "pass this without
 * content", "path left out", and a label for an action no tool here does ("mute, unmute", "leave: the one name").
 */
function unofferedOptions(words, own) {
  const op = chatgptOperations().find(each => each.name === own.name);
  const target = toolDefinitions().find(t => t.name === op?.target)?.inputSchema;
  const takes = new Set(fieldNames(own.inputSchema));
  const lacks = [...new Set([...Object.keys(target?.properties ?? {}), ...(op?.nested ? fieldNames(target.properties[op.nested]) : [])])].filter(key => !takes.has(key));
  const wrong = [];
  if (lacks.length) {
    const list = "(?:[a-z_]+(?:, and |, or |, | and | or ))*";
    const key = `(?:${lacks.sort((a, b) => b.length - a.length).join("|")})(?![\\w-]|\\.\\w)`;
    for (const shape of [
      `(?<!\\w)(?:pass(?:ing)?|unless|takes?|include|drop|leave out|(?:pass|this|it|part|again) with(?:out)?|(?:^|\\w)'s) (${list}${key})(?! (?:of|to|on|in) )`,
      `(?<!\\w)(?:with|or) (${key})(?= (?:the|\\(|is passed|are passed|instead))`,
      `(?<![\\w-])(${key})(?= (?:(?:is |are )?(?:passed|left out)|argument)(?!\\w))`,
    ]) wrong.push(...[...words.matchAll(new RegExp(shape, "g"))].flatMap(m => m[1].split(/\W+/).filter(word => lacks.includes(word))));
  }
  // An option said to be left out, or optional, that this tool requires.
  for (const need of own.inputSchema.required ?? []) {
    if (new RegExp(`(?<!\\w)(?:${need} (?:is )?left out|(?:leave|leaving) (?:the )?${need} out|(?:leave out|omit|without) (?:the )?${need})(?!\\w)`).test(words)) wrong.push(need);
    if (own.inputSchema.properties[need]?.description === words && /^optional|(?<!\w)omit|leave (?:it|this) out/i.test(words)) wrong.push(need);
  }
  // Labels: "reply, resolve, mute: the thread id". A label is an action, and one of the operations here has to do it.
  const nested = op?.nested && target.properties[op.nested];
  if (nested) {
    const done = new Set(["send", ...chatgptOperations().filter(each => each.nested === op.nested).flatMap(each => [each.fixed?.action, ...(each.fields ?? [])])]);
    const actions = [...(nested.properties.action?.enum ?? []), ...Object.keys(nested.properties)];
    for (const [, label] of words.matchAll(/(?:^|[.;] )((?:[a-z_]+(?:, | and | or ))*[a-z_]+)(?: \([^)]*\))?: /g)) wrong.push(...label.split(/, | and | or /).filter(each => actions.includes(each) && !done.has(each)));
  }
  return [...new Set(wrong)].map(key => `${own.name}: ${key}`);
}
/** Each option `words` gives a tool that does not take it. `own` is the tool whose own description this is, if any. */
function wrongOptions(words, tools, own = null) {
  const byName = new Map(tools.map(tool => [tool.name, tool]));
  const named = new RegExp(`(?<![\\w/])(${[...byName.keys()].sort((a, b) => b.length - a.length).join("|")})(?![\\w/]|\\.\\w)`, "g");
  const wrong = [];
  for (const clause of words.split(/(?<=[.;!?])\s+|\n+/)) {
    const calls = [...clause.matchAll(named)].filter(m => m[1].includes("_") || /^`?(?: \{| with |,? and [a-z_]+:| about\b)/.test(clause.slice(m.index + m[1].length)));
    const pieces = [[own, clause.slice(0, calls[0]?.index ?? clause.length)], ...calls.map((m, at) => [byName.get(m[1]), clause.slice(m.index + m[1].length, calls[at + 1]?.index ?? clause.length)])];
    for (const [tool, said] of pieces) {
      if (!tool) continue;
      if (tool !== own) wrong.push(...unofferedOptions(said, tool));
      const takes = new Set(fieldNames(tool.inputSchema));
      const call = /^`? \{/.exec(said);
      const options = call ? topKeys(braced(said, said.indexOf("{"))).filter(key => !Object.hasOwn(tool.inputSchema.properties, key)) : [...said.matchAll(OPTION)].map(m => m[1] ?? m[2] ?? m[3]).filter(key => !takes.has(key) && (tool !== own || ARGUMENTS.has(key)));
      wrong.push(...options.map(key => `${tool.name}: ${key}`).filter(each => !ABOUT_ANOTHER_CALL.has(each)));
    }
  }
  for (const [family] of words.matchAll(/(?<!\w)fetch [a-z]+:(?!\d|YYYY)/gi)) if (UNFETCHABLE.has(family.toLowerCase())) wrong.push(`fetch: ${family.slice(6)}`);
  // The part 3 retest (2026-12-25): `fetch` takes an id, so nothing is "used through fetch on" a site.
  if (/(?<!\w)through fetch on(?!\w)/.test(words)) wrong.push("fetch: on");
  // Where an etag goes back to: each tool named has to take one.
  for (const [, said] of words.matchAll(/etag back to ((?:[a-z_]+(?:, | or | and ))*[a-z_]+)/g)) {
    wrong.push(...said.split(/, | or | and /).filter(name => byName.has(name) && !fieldNames(byName.get(name).inputSchema).includes("expected_etag")).map(name => `${name}: expected_etag`));
  }
  // An operation's own name: there is no `action` to give, and `status` or `check` is a tool.
  if (own && !own.inputSchema.properties.action) wrong.push(...[...words.matchAll(/(?<!\w)action "([a-z_]+)"/g)].map(m => `${own.name}: ${m[1]}`));
  for (const [, verb] of words.matchAll(/(?<!\w)call (status|check|publish|history|domain) first/g)) wrong.push(`call: ${verb}`);
  if (/(?<!\w)a site (?:status|check)(?!\w)|with site status/.test(words)) wrong.push("site: status or check");
  // A field named beside another: "(or new_start)", "and a revision".
  if (own) {
    const here = new Set(fieldNames(own.inputSchema));
    wrong.push(...[...words.matchAll(/\(or ([a-z]+_[a-z_]+)\)|(?<!\w)(?:and|with) a (revision)(?!\w)/g)].map(m => m[1] ?? m[2]).filter(key => !here.has(key)).map(key => `${own.name}: ${key}`));
  }
  if (own) {
    wrong.push(...unofferedOptions(words, own));
    // "pass from and to", "pass grep": an argument the same tool takes from other clients, and not here.
    const target = chatgptOperations().find(op => op.name === own.name)?.target;
    const here = new Set(fieldNames(own.inputSchema));
    for (const key of fieldNames(toolDefinitions().find(t => t.name === target)?.inputSchema)) {
      if (!here.has(key) && new RegExp(`(?<!\\w)pass(?:ing)? (?:[a-z_]+(?:,| and| or) )*${key}(?!\\w)|\\b(?:grep|glob|regex)\\b(?<=${key})`).test(words)) wrong.push(`${own.name}: ${key}`);
    }
  }
  return [...new Set(wrong)];
}
const everyOffer = new Set([...everyTool, ...offeredHere]);
const enumValues = schema => [...(schema?.enum ?? []), ...Object.values(schema?.properties ?? {}).flatMap(enumValues), ...(schema?.items ? enumValues(schema.items) : [])];
/** Names with an underscore that are neither a tool nor an argument, each read in its place. */
const NOT_A_TOOL = new Set([
  "age_days", "last_at", "last_from", "asker_waiting", "asker_gone", // what `asks` answers
  "linked_from_here", "links_here", "related_text", // what `related_notes` answers
  "ok_from", // what `send_email` answers
  "orient_mark", // the line `orient` ends with
  "remember_fact", // an action `list_changes` shows
  "date_created", "date_modified", "created_at", "updated_at", "runs_on", // lines a note may have
]);
/**
 * Names this connection is not offered: a tool of either interface, or any other name_like_this that is no argument or
 * value of its tools. `orient` sent ChatGPT to `search_web` and `draw_visual`, which are Tex's own and on no list here.
 */
const absentNames = (words, tools) => {
  const offered = new Set(tools.map(t => t.name));
  const known = new Set([...offered, ...tools.flatMap(t => [...fieldNames(t.inputSchema), ...enumValues(t.inputSchema)]), ...NOT_A_TOOL]);
  return [...new Set([...[...words.matchAll(/(?<![\w/.@-])[a-z]+(?:_[a-z]+)+(?![\w/-]|\.\w)/g)].map(m => m[0]).filter(name => !known.has(name)), ...staleNames(words), ...[...everyOffer].filter(name => name.includes("_") && !offered.has(name) && new RegExp(`(?<![\\w/])${name}(?![\\w/])`).test(words))])];
};
const spokenBy = tool => { const all = [tool.title, tool.description]; const walk = schema => { for (const field of Object.values(schema?.properties ?? {})) { if (field.description) all.push(field.description); walk(field); } if (schema?.items) { if (schema.items.description) all.push(schema.items.description); walk(schema.items); } }; walk(tool.inputSchema); return all; };
// The sweep itself, on the wording the final QA found, each with the real tool list.
const sampleTool = name => listed.find(t => t.name === name);
for (const [words, own, fault, field] of [
  ["To prove nothing does, search with args { grep: true } (the query is the text)", null, "search: args"],
  ["first find the email being answered with an email search (search with args { email: true })", null, "search: args"],
  ['read its thread with fetch <note> { mail: "<t_ id>" }', "asks", "asks: mail"],
  ["pass from and to (YYYY-MM-DD, at most 14 days) instead", "search", "search: to"],
  ["For exact text, pass grep (a string, or a regex with regex: true) instead", "search", "search: grep"],
  ["for note paths by pattern, glob", "search", "search: glob"],
  ["read_note { path, mail: true, thread }", null, "read_note: thread"],
  ["Three or more bots: a group (see group).", "send_note_mail", "send_note_mail: group"],
  ["read_note with mail: true and colour: true", null, "read_note: colour"],
  // Bug Basher's retest, 2026-12-25, each as production said it, and what the wider sweep then found.
  ["save that part back with create_note or update_note's section or edits, never as the whole note.", "read_note", "update_note: edits"],
  ["The whole note, or with section the section's new text.", "create_note", "create_note: section"],
  ["Required unless comment or edits is passed instead.", "update_note", "update_note: comment"],
  ["Required unless comment or edits is passed instead.", "update_note", "update_note: edits"],
  ["Nothing was changed. Save that part with section (the heading you read) or edits ([{ old, new }]).", "update_note", "update_note: section"],
  ['To add to the note, pass insert: "append" (or "prepend"), with section to add under one heading.', "update_note", "update_note: insert"],
  ["Frontmatter is not access control; pass the matching visibility argument.", "update_note", "update_note: visibility"],
  ["note no longer exists; write again without expected_etag to recreate it", "update_note", "update_note: expected_etag"],
  ["Etag from read_note; omit only when creating a new note.", "update_note", "update_note: expected_etag", "expected_etag"],
  ['"project:<id>" (e.g. "project:SUPA-12"), path left out: the project\'s own mail.md', "send_note_mail", "send_note_mail: path"],
  ["which of their connected Google accounts, by address (fetch calendar: names each).", "create_calendar_event", "fetch: calendar:"],
  ["reply, resolve, reopen, delete, mute, unmute (and optionally read): the thread id, e.g. k7f2.", "reply_to_comment", "reply_to_comment: unmute"],
  ["In a bot's own folder it is that bot without this. leave: the one name to leave as.", "send_note_mail", "send_note_mail: leave"],
  ["Change a sheet's rows instead of rewriting it; pass this without content, with path a .csv.", "change_sheet_rows", "change_sheet_rows: content"],
]) {
  const tool = own && structuredClone(sampleTool(own));
  if (field) tool.inputSchema.properties[field].description = words; // said of that field
  assert.ok(wrongOptions(words, listed, tool).includes(fault), `${fault} is seen in: ${words}`);
}
for (const [words, own] of [
  ['read its thread with read_note, its path and mail: "<t_ id>"', "asks"],
  ["change_sheet_rows { path, rows: { append: [{...}] } }", null],
  ['pass context: "@name" with the rest of the path', "search"],
  ["search before you ask the person something", null],
  ["Optional filters, all must hold: [{ column, op, value }]", "read_sheet"],
  ["Each result gives an email:<address>/<id> id to fetch.", "search_email"],
  ["Create a new Markdown note, including supported page and form content and optional images.", "create_note"],
  ["send: the message, up to 4000 characters.", "send_note_mail"],
  ["add and reply: what you are saying, up to 5000 characters.", "add_comment"],
  ["by address. create puts it there; otherwise only that one is searched.", "edit_calendar_event"],
]) assert.deepEqual(wrongOptions(words, listed, own && sampleTool(own)), [], words);
assert.deepEqual(absentNames("Use the create_link tool", listed), []);
assert.deepEqual(absentNames("search_web with pictures: true, or draw the places with `draw_visual` (template map)", listed), ["search_web", "draw_visual"]);
assert.deepEqual(absentNames('"ack", with reply_to, for "noted"', listed), ["reply_to"]);
const TOPICS = ["tools", "access", "website", "pages", "health"];
for (const token of ["priv-token", "team-token"]) {
  const tools = (await rpc("tools/list", {}, token)).tools;
  if (token === "team-token") {
    assert.ok(!tools.some(t => t.name === "create_link") && tools.some(t => t.name === "send_email"), "the team connection has fewer tools");
    assert.deepEqual(absentNames("Use the create_link tool", tools), ["create_link"]);
  }
  const about = tools.find(t => t.name === "orient").inputSchema.properties.about.description;
  for (const topic of TOPICS) assert.ok(about.includes(topic), topic);
  assert.equal(about, `${TOPICS.join(", ")}, or the name of one exposed tool. Omit for the workspace overview.`, "a topic added to orient is added to TOPICS, so it is called here");
  for (const tool of tools) for (const words of spokenBy(tool)) {
    assert.deepEqual(absentNames(words, tools), [], `${token} ${tool.name}: ${words}`);
    assert.deepEqual(wrongOptions(words, tools, tool), [], `${token} ${tool.name}: ${words}`);
  }
  const topics = [...TOPICS, ...["decision", "research", "plan", "status", "review", "trip"].map(name => `template ${name}`)];
  for (const [name, args] of [["orient", {}], ["scope_info", {}], ...topics.map(topic => ["orient", { about: topic }]), ...tools.map(t => ["orient", { about: t.name }])]) {
    const result = await call(name, args, token);
    const words = text(result);
    assert.ok(!result.isError && words, `${token} ${name} ${JSON.stringify(args)}: ${words}`);
    // The schema is JSON, read field by field above.
    const prose = words.split("\n\nInput schema:\n")[0];
    assert.deepEqual(absentNames(prose, tools), [], `${token} ${name} ${JSON.stringify(args)}`);
    assert.deepEqual(wrongOptions(prose, tools), [], `${token} ${name} ${JSON.stringify(args)}`);
  }
}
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
    { area: "areas/sample", create: true, bot: { name: "sample", webhook: { header: MADE_UP } } },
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
  ["join_note_mail", { path: "tex/quoted.md", join: "sample", device: "a".repeat(32) }, /person.s\. Leave device out\n/],
  ["set_area", { bind_bot: "nobody-sample" }, /Make it first with set_area \{ bot/],
  ["send_google_chat_message", { space: "", text: "sample" }, /Call list_google_chat_spaces to list them/],
]) {
  const refused = await call(name, args);
  assert.equal(refused.isError, true, name);
  assert.match(text(refused), says, name);
  assert.deepEqual(staleNames(text(refused)), [], text(refused));
}
/*
  A REFUSAL NAMES ONLY OPTIONS THE TOOL THAT GAVE IT HAS.

  Bug Basher's retest (2026-12-25): `update_note` refused a part's etag by offering `section` and `edits`, and following
  it was refused again. Each is called here as a first try would, and its own words are read against that tool's fields.
*/
const LONG = "tex/long.md";
const longText = `# Long\n\n## One\n${Array.from({ length: 30 }, (_, at) => `line ${at}`).join("\n")}\n\n## Two\nwords\n`;
const etagOf = result => /^etag: (.+)$/m.exec(text(result))[1];
assert.equal((await call("create_note", { path: LONG, content: longText })).isError, undefined);
assert.equal((await call("create_note", { path: "tex/cells.csv", content: "name:text\nAda\n" })).isError, undefined);
const partEtag = etagOf(await call("read_note", { path: LONG, section: "Two" }));
const wholeEtag = etagOf(await call("read_note", { path: LONG }));
assert.match(partEtag, /;part/);
for (const [name, args, says] of [
  ["update_note", { path: LONG, content: "## Two\nnew", expected_etag: partEtag }, /Nothing was changed\. Read the whole note, change it there, and save all of it\./],
  ["update_note", { path: LONG, content: "# Long", expected_etag: wholeEtag }, /Save the whole note with your change in it, keeping the rest\./],
  ["save_notes", { notes: [{ path: LONG, content: "## Two\nnew", expected_etag: partEtag }] }, /Read the whole note, change it there, and save all of it\./],
  ["save_notes", { notes: [{ path: LONG, content: "# Long" }] }, /Save the whole note with your change in it, keeping the rest\./],
  ["update_note", { path: LONG, content: `---\nvisibility: team\n---\n${longText}`, expected_etag: wholeEtag }, /change that line to match, or leave it out/],
  ["update_note", { path: "tex/gone.md", content: longText, expected_etag: "gone" }, /make it again with create_note/],
  ["add_comment", { path: "tex/cells.csv", quote: "Ada", text: "Sample" }, /the person adds it in the Context app/],
  ["resolve_comment", { path: "tex/cells.csv", thread: "zzzz" }, /read the sheet with read_sheet and comments: true, which lists/],
  ["join_note_mail", { path: LONG, join: "??" }, /^join must be a short name/],
  ["send_note_mail", { path: LONG, text: "Sample", as: "??" }, /^as is the bot this line is from/],
  ["send_note_mail", { path: LONG, text: "Sample", to: "project:NONE-1" }, /no project with id NONE-1/],
  ["change_sheet_rows", { path: "tex/none.csv", rows: { append: [{ name: "Ada" }] } }, /save the sheet first/],
]) {
  const refused = await call(name, args);
  const own = /"message":(".*")\}$/m.exec(text(refused))?.[1] ?? text(refused).split("\n\n")[0];
  assert.equal(refused.isError, true, `${name}: ${own}`);
  assert.match(own, says, name);
  assert.deepEqual(staleNames(own), [], own);
  assert.deepEqual(wrongOptions(own.replaceAll('\\"', '"'), listed, sampleTool(name)), [], `${name}: ${own}`);
}
assert.ok(text(await call("read_note", { path: LONG })).includes("line 29"), "nothing refused was saved");
// The path is a person's: one that says the same words as a refusal comes back as written.
const nested = await call("add_comment", { path: "mail.used is mine.md", quote: "x", text: "Sample" });
assert.ok(nested.isError && !/^used is mine/.test(text(nested)), text(nested));
assert.equal((await call("update_note", { path: LONG, content: `${longText}more\n`, expected_etag: etagOf(await call("read_note", { path: LONG })) })).isError, undefined);
const versions = text(await call("read_note", { path: LONG, versions: true }));
assert.match(versions, /; put one back by saving its text with update_note\.$/);
assert.deepEqual(staleNames(versions), [], versions);
const sourceWords = [new URL("../src/", import.meta.url), new URL("../../../packages/shared/src/texContract/", import.meta.url)]
  .flatMap(root => readdirSync(root, { recursive: true }).filter(file => /\.c?js$/.test(file) && !file.startsWith("mcp/chatgpt/")).map(file => readFileSync(new URL(file, root), "utf8")))
  .join("\n").replace(/["'`]\s*\+\s*["'`]/g, "").replaceAll('\\"', '"').replaceAll("\\'", "'");
for (const words of REFUSAL_WORDS) {
  assert.ok(sourceWords.includes(words), `no refusal says this any more: ${words}`);
  assert.deepEqual(staleNames(inChatgptNames(words)).filter(name => !["calendar_event", "google_chat", "forward_rule"].includes(name)), [], words);
}
for (const [from] of Object.values(OPERATION_WORDS).flat()) assert.ok(sourceWords.includes(from), `no refusal says this any more: ${from}`);
// The same words, for refusals this harness cannot reach: no option that no operation here takes.
const everyField = new Set(allTools.flatMap(t => fieldNames(t.inputSchema)));
for (const words of REFUSAL_WORDS) {
  const said = inChatgptNames(words);
  // Listed because it is reworded: one that comes back as it was has lost its rewording. A tool's own name is swapped for the operation's later.
  if (!/calendar_event|google_chat|forward_rule/.test(words)) assert.notEqual(said, words, `listed as reworded, and is not: ${words}`);
  for (const [, key] of said.matchAll(/(?<![\w"-])([a-z_]+): (?=true\b|false\b|["[{<])/g)) assert.ok(everyField.has(key), `${key}: ${said}`);
  assert.doesNotMatch(said, /[Ff]etch calendar:|\bargs \{|\bsite: \{|with site /, said);
}
assert.match(explicitWords(invitationsSection([{ slug: "sample", name: "Sample", role: "editor" }])), /On their yes, join_workspace \{ workspace, answer: "join", person_said: their words \};/);
// Website and workspace answers, which this harness is refused: the sentence as its source writes it, inside a person's words.
for (const [from, to] of ANSWER_WORDS) {
  assert.ok(sourceWords.includes(from), `no answer says this any more: ${from}`);
  assert.deepEqual([...staleNames(to), ...wrongOptions(to, allTools), ...absentNames(to, allTools)], [], to);
  const answer = { content: [{ type: "text", text: `to publish: ${from}\nA page that says ${from}` }] };
  assert.equal(asChatgpt("check_website", answer), `to publish: ${to}\nA page that says ${from}`);
  assert.equal(asChatgpt("orient", answer), text(answer), "orient carries the front page");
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
assert.match(cells, /To add rows, use change_sheet_rows \{ path, rows: \{ append: \[\{\.\.\.\}\] \} \}\.$/);
assert.deepEqual(wrongOptions(cells, listed), [], cells);
assert.match(text(await call("fetch", { id: SHEET })), /use change_sheet_rows/);
assert.match(text(await rpc("tools/call", { name: "fetch", arguments: { id: SHEET } }, "priv-token", "/mcp")), /write with action rows/, "other clients keep their own names");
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
const teamForm = text(await call("create_form", { path: "1-projects/portable/team-form.md", submit: "member", fields: [{ name: "answer", type: "line", max: 80 }] }, "team-token"));
assert.match(teamForm, /the person makes a link to it in the Context app\. Without one/);
assert.deepEqual(absentNames(teamForm, (await rpc("tools/list", {}, "team-token")).tools), [], teamForm);
assert.match(answerInChatgptNames({ name: "change_sheet_rows", target: "write_note" }, toolError("then save the row (write action rows, update { match: { id }, set: { state, link, by, at } })"), offeredHere).content[0].text, /^then save the row \(change_sheet_rows with rows: /);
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
  THE PART 3 RETEST (2026-12-25), and the same faults beside them.

  Each was read off production: a description that sent an etag to `create_note`, the second and third `manage` lines of an
  overview, website refusals naming `action` and `status`, a length field naming `new_start` on a create, and `fetch` answers
  asking for arguments `fetch` does not have. Each is read here from what the tool lists or answers.
*/
// Two workspaces that miss folders put the same line in one overview more than once.
const missingFolders = systemFoldersSection({ jobs: { inbox: "inbox" }, folders: [] });
assert.equal(missingFolders.split("`manage` action `folder_job`").length, 2, "the line this test repeats");
const overview = asChatgpt("orient", { content: [{ type: "text", text: [missingFolders, missingFolders, missingFolders].join("\n\n") }] });
assert.deepEqual(staleNames(overview), [], overview);
assert.equal(overview.split("`set_folder_job`").length, 4, overview);
// Website refusals, as a first try meets them.
for (const [name, args] of [
  ["check_website", { inspect: "x" }],
  ["read_website_history", { inspect: "x" }],
  ["read_website_history", { revision: -1 }],
  ["publish_website", { draft: "x" }],
  ["screenshot_website", { page: "x" }],
  ["connect_website_domain", { hostname: "two words" }],
]) {
  const refused = await call(name, args);
  const said = refused.content[0].text;
  assert.equal(refused.isError, true, `${name}: ${said}`);
  assert.deepEqual([...staleNames(said), ...wrongOptions(said, listed, sampleTool(name))], [], `${name}: ${said}`);
}
// The history of one version, which says how to put it back.
const version = { revision: 3, publishedAt: 0, addedSince: [], withheld: 0, more: [], files: [{ path: "website/index.md", text: "To roll back, write each file below with write " }] };
const history = asChatgpt("read_website_history", await toolSiteAction({ site: async () => ({ version }) }, { site: { action: "history", revision: 3 } }));
assert.deepEqual(staleNames(history.split("\n")[0]), [], history);
assert.ok(history.endsWith("To roll back, write each file below with write \n````"), "a page keeps its own words");
/*
  `fetch` takes an id and nothing else, so no answer to it may ask for more. Every keyword id its source routes is read,
  for both connections, and a long note, whose answer says where it reads on.
*/
const keywordIds = [...readFileSync(new URL("../../../packages/shared/src/texContract/v2SearchFetch.cjs", import.meta.url), "utf8").matchAll(/^  "([a-z]+:)": \{ name/gm)].map(m => m[1]);
assert.ok(keywordIds.includes("calendar:") && keywordIds.includes("notes:") && keywordIds.includes("vault:"), keywordIds.join(" "));
for (const token of ["priv-token", "team-token"]) {
  const tools = (await rpc("tools/list", {}, token)).tools;
  for (const id of [...keywordIds.filter(each => each !== "apps:"), "calendar:2027-01-04", "chat:spaces/sample", "tex/picture.png", "email:a@example.com/sample"]) {
    const answer = (await call("fetch", { id }, token)).content[0].text;
    assert.doesNotMatch(answer, /missing required argument/, `${token} ${id}: ${answer}`);
    assert.deepEqual([...staleNames(answer), ...wrongOptions(answer, tools)], [], `${token} ${id}: ${answer}`);
  }
}
assert.match(text(await call("fetch", { id: "calendar:" })), /calendar:YYYY-MM-DD.*read_calendar with date/);
assert.match(text(await call("fetch", { id: "@primary/calendar:" })), /read_calendar with date|no access/);
assert.equal((await call("create_note", { path: "tex/very-long.md", content: `# Long\n\n## Part\n${"word word word word word word word word\n".repeat(3000)}` })).isError, undefined);
for (const id of ["tex/very-long.md", "tex/very-long.md#Part"]) {
  const long = (await call("fetch", { id })).structuredContent.text;
  assert.match(long, /^more: read_note with this path and lines: /m, long.slice(0, 600));
}
// A saved key's line, which only a vault with entries says.
const keyLine = "- Sample (secret, usable through fetch on api.example.com) id: sample";
assert.ok(readFileSync(new URL("../src/tools/vault.js", import.meta.url), "utf8").includes(", usable through fetch on "));
for (const said of [asChatgpt("list_saved_credentials", { content: [{ type: "text", text: keyLine }] }), fetchedInChatgptNames("vault:", keyLine)]) {
  assert.equal(said, "- Sample (secret, its key is only for api.example.com) id: sample");
}
// An email with an attachment, and where a long one reads on.
const mailStore = { email: { read: async () => ({ ok: true, message: { address: "a@example.com", date: "d", from: "f", to: "t", subject: "s", text: "body", attachments: [{ filename: "a.pdf" }] } }) } };
const emailSaid = await toolReadEmail(mailStore, { id: "email:a@example.com/sample" });
assert.ok(text(emailSaid).includes("args { attachment"), "other clients keep their own words");
for (const said of [asChatgpt("read_email", emailSaid), fetchedInChatgptNames("email:a@example.com/sample", text(emailSaid))]) {
  assert.match(said, /To read one, call read_email with this id and attachment: its number\./);
}
assert.equal(
  fetchedInChatgptNames("email:a@example.com/sample", 'more: fetch id "email:a@example.com/sample" with args { attachment: 1, start: 9 }'),
  'more: read_email { id: "email:a@example.com/sample", attachment: 1, start: 9 }',
);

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

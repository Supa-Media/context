import { hostOnServer, readNote, readNotes } from "../packages/sdk/operations.js";
import { translateFetch } from "../apps/mcp/src/tools/v2/searchFetch.js";
import { NOTE_READ_PATH } from "../apps/mcp/src/live/noteReadRoute.js";
import { NOTE_READ_MANY_PATH, READ_MANY_PATHS } from "../apps/mcp/src/live/noteReadManyRoute.js";
import { baseToolDefinitions } from "../apps/mcp/src/tools/schemas.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import ts from "typescript";
import { inspectSdk, inventory, sdkBindings, appReads, declaredReads, legacy, directCalls, additions, asksThroughSdk, callsSdk, checkClients, gained, movedFrom } from "./sdk-guard.mjs";

test("every gateway entry is accounted for; one property operation shares a tool with older operations", () => {
  const report = inspectSdk();
  assert.ok(report.sdk.includes("notes.properties"));
  assert.ok(report.sdk.includes("notes.query"));
  assert.ok(report.human.some(x => x.includes("/machines/app/answer")));
  assert.ok(report.legacy.includes("tool:project_authority.vote"));
  assert.ok(!report.legacy.includes("tool:write_note.properties"));
});

test("unregistered routes, operations and loss of a binding break the gate", () => {
  for (const id of ["route:/new", "tool:project_authority.surprise", "manage.surprise", "tool:write_note.new_field"]) {
    assert.throws(() => inspectSdk({ entries: [...inventory(), id] }), /unregistered/);
  }
  assert.throws(() => inspectSdk({ bindings: [] }), /unregistered/);
  assert.throws(() => inspectSdk({ bindings: [...sdkBindings, sdkBindings[0]] }), /duplicate/);
  assert.throws(() => inspectSdk({ previous: legacy.slice(1) }), /grew/);
  assert.throws(() => inspectSdk({ entries: inventory().filter(x => x !== "tool:write_note.properties") }), /missing/);
  const [edit, ...rest] = sdkBindings;
  assert.throws(() => inspectSdk({ bindings: [{ ...edit, agent: { ...edit.agent, name: "fake" } }, ...rest] }), /MCP/);
});

test("a read only an app's screens ask for needs a real agent call and a screen that asks for that read", () => {
  assert.ok(inspectSdk().sdk.includes("app:projects.unreached"));
  assert.throws(() => inspectSdk({ reads: {} }), /unregistered SDK entry: (app:(projects\.unreached|areas\.stopping)|route:\/files\/app-action)/);
  assert.throws(() => inspectSdk({ entries: [...inventory(), "app:projects.other"] }), /unregistered SDK entry: app:projects\.other/);
  assert.throws(() => inspectSdk({ reads: { ...appReads, "app:projects.gone": appReads["app:projects.unreached"] } }), /missing app read/);
  assert.throws(() => inspectSdk({ reads: { "app:projects.unreached": "apps/mobile/features/console/files/listBlock/writeProperty.ts" } }), /missing SDK client/);
  const id = "app:projects.unreached";
  const declaring = change => new Map([[id, { ...declaredReads.get(id), ...change }]]);
  assert.throws(() => inspectSdk({ declared: declaring({ agent: { tool: "gone", args: {} } }) }), /missing agent call/);
  assert.throws(() => inspectSdk({ declared: declaring({ agent: { tool: "orient", args: { nonsense: "health" } } }) }), /missing agent call/);
  assert.throws(() => inspectSdk({ declared: declaring({ action: "another" }) }), /missing SDK client/);
  const uses = call => callsSdk("app.ts", 'import { readApp } from "@context/sdk/operations"; ' + call, "readApp", "call", { app: "a", action: "b" });
  assert.equal(uses('readApp.call(send, { app: "a", action: "b", args: {} })'), true);
  assert.equal(uses('readApp.call(send, { app: "a", action: "c" })'), false);
  assert.equal(uses('readApp.call(send)'), false);
});

test("adding an unmediated client call in an old file is detected, including a second call", () => {
  const read = text => directCalls("demo.ts", text);
  const old = read('fetch("/files/a")');
  assert.deepEqual(additions(old, read('// fetch("fake")\nfetch( "/files/a" )')), []);
  assert.equal(additions(old, read('fetch("/files/a"); fetch("/files/a")')).length, 1);
  assert.equal(additions(old, read('fetch("/files/b")')).length, 1);
  assert.ok(read('useMutation(api.functions.team.change)').length);
  assert.ok(read('send({ action: "new_action" })').length);
});

test("an app's own files ask through the SDK as the console does, wherever they are in its package", () => {
  for (const path of ["apps/mobile/features/a.ts", "packages/projects/screens/StepTrack.tsx", "packages/projects/rules/newProject.js",
    "packages/projects/save.js", "packages/app-sdk/data.js", "packages/bots/screens/page/HookRows.tsx", "packages/mail/screens/app/a.ts", "packages/organization/screens/a.ts"]) assert.equal(asksThroughSdk(path), true, path);
  for (const path of ["packages/projects/tests/a.test.ts", "packages/projects/tests/helper.ts", "packages/shared/src/a.cjs", "packages/sdk/data.js", "packages/sdk/screens/index.d.ts"]) {
    assert.equal(asksThroughSdk(path), false, path);
  }
});

test("an unused import, a comment and a local namesake cannot register a client", () => {
  const uses = source => callsSdk("app.ts", source, "propertyEdit", "apply");
  const imported = 'import { propertyEdit } from "@context/sdk";';
  assert.equal(uses(imported + ' // propertyEdit.apply()'), false);
  assert.equal(uses('propertyEdit.apply()'), false);
  assert.equal(uses(imported + ' propertyEdit.apply(text, changes)'), true);
  const narrow = imported.replace("@context/sdk", "@context/sdk/data");
  assert.equal(uses(narrow + " propertyEdit.apply(text, changes)"), true);
  assert.equal(uses(narrow + " // propertyEdit.apply()"), false);
  assert.equal(uses(narrow.replace("/data", "/other") + " propertyEdit.apply()"), false);
  assert.equal(callsSdk("app.ts", 'import { readNoteDirectory } from "@context/sdk/data"; readNoteDirectory.call()', "readNoteDirectory", "call"), false);
  const [edit, query] = sdkBindings;
  assert.throws(() => inspectSdk({ bindings: [{ ...edit, client: edit.client.slice(0, 1) }, query, ...sdkBindings.slice(2)] }), /missing SDK client/);
  assert.throws(() => inspectSdk({ bindings: [edit, { id: "fake", path: "/fake", handoff: "ask" }] }), /handoff/);
});

test("a concurrent success cannot hide a failed SDK guard in the local check", async () => {
  const { runGuards } = await import("./precheck-parts.mjs");
  const status = await runGuards(["setup", "sdk", "other"], {}, async (_, task) => task === "sdk" ? 1 : 0);
  assert.equal(status, 1);
});

test("a client binding cannot claim a different SDK operation", () => {
  const [edit, query] = sdkBindings;
  const noCall = ["apps/mobile/features/console/files/listBlock/model.ts", ...edit.client.slice(1)];
  assert.throws(() => inspectSdk({ bindings: [{ ...edit, client: noCall }, query, ...sdkBindings.slice(2)] }), /missing SDK client/);
  const extra = { ...edit, field: "extra", id: "notes.extra" };
  assert.throws(() => inspectSdk({ entries: [...inventory(), "tool:write_note.extra"], bindings: [...sdkBindings, extra] }), /missing SDK client/);
  assert.throws(() => inspectSdk({ bindings: [{ ...edit, mcp: undefined }] }), /missing MCP/);
  assert.throws(() => inspectSdk({ bindings: [{ ...edit, apply: undefined }] }), /missing implementation/);
});

test("an operation inside write_note.edits needs its own registration", () => {
  const definitions = structuredClone(baseToolDefinitions());
  const fields = definitions.find(tool => tool.name === "write_note").inputSchema.properties;
  fields.edits.items.properties.op = { type: "string", enum: ["extra_edit"] };
  const entries = inventory(definitions);
  assert.throws(() => inspectSdk({ entries }), /unregistered SDK entry: tool:write_note\.edits\[\]\.extra_edit/);

  // Move the fixture's registered field to the nested selector. The live
  // descriptor, client invocation and actual gateway schema are unchanged.
  delete fields.properties;
  const bindings = sdkBindings.map(binding => binding.id === "notes.properties"
    ? { ...binding, field: "edits[].extra_edit" }
    : binding);
  assert.deepEqual(inspectSdk({ entries: inventory(definitions), bindings }).sdk, ["notes.properties", "notes.query", "notes.read", "notes.readMany", "bots.key", "bots.environment-status", "bots.environment-disconnect", "bots.environment-openrouter-share", "bots.logins-status", "bots.logins-approve", "bots.logins-withdraw", "bots.restart", "notes.moveAcross", "hosting.server", "mail.later", "mail.archive", "mail.bring_back", "app:projects.unreached", "app:areas.stopping", "app:organization.stopping", "app:bots.stopping"]);
});

test("every top-level write field needs registration, including open-ended selectors", () => {
  for (const key of ["op", "action"]) {
    const definitions = structuredClone(baseToolDefinitions());
    const fields = definitions.find(tool => tool.name === "write_note").inputSchema.properties;
    fields[key] = { type: "string" };
    assert.throws(() => inspectSdk({ entries: inventory(definitions) }), /unregistered SDK entry/);
  }
});

test("the folder query requires the read binding, the route and the actual fetch translation", () => {
  const [edit, query] = sdkBindings;
  assert.throws(() => inspectSdk({ bindings: [edit] }), /unregistered/);
  assert.throws(() => inspectSdk({ bindings: [edit, { ...query, path: "/other" }] }), /missing implementation/);
  assert.throws(() => inspectSdk({ bindings: [edit, { ...query, mcp: () => ({ name: "fetch", arguments: { id: "products/" } }) }] }), /missing MCP/);
  const defs = structuredClone(baseToolDefinitions());
  delete defs.find(d => d.name === "list_notes").inputSchema.properties.query;
  assert.throws(() => inspectSdk({ entries: inventory(defs) }), /missing tool:list_notes.query/);
});

test("the folder query cannot lose app attribution or widen the MCP schema", () => {
  const definitions = structuredClone(baseToolDefinitions());
  const fields = definitions.find(d => d.name === "list_notes").inputSchema.properties.query.properties;
  for (const app of [undefined, { type: "string" }, { ...fields.app, enum: ["projects"] }]) {
    fields.app = app;
    assert.throws(() => inventory(definitions), /query app ID/);
  }
  const [edit, query, ...rest] = sdkBindings;
  const drop = { ...query, mcp: ({ app, ...input }) => query.mcp(input) };
  assert.throws(() => inspectSdk({ bindings: [edit, drop, ...rest] }), /missing MCP mapping/);
});

test("bot controls send the same bot and version through MCP and the console", () => {
  for (const binding of sdkBindings.filter(entry => entry.id.startsWith("bots."))) {
    const op = binding.id.slice(5);
    if (op === "key") continue; // The app-only input and the MCP link are checked below.
    const input = op === "logins-approve" ? { bot: "ledger", version: "a".repeat(64) }
      : op === "environment-status" ? { bot: "ledger", environment: "dev" }
      : op === "environment-disconnect" ? { bot: "ledger", environment: "dev", harness: "openrouter" }
      : op === "environment-openrouter-share" ? { bot: "ledger", environment: "dev", recipient: "nora", allow: false }
      : { bot: "ledger" };
    const body = binding.call(value => value, input);
    assert.deepEqual(body, { op, ...input });
    assert.deepEqual(binding.mcp(input), { name: "manage", arguments: { action: "area", args: { bot_run: body } } });
    if (op === "logins-approve") assert.throws(() => binding.mcp({ bot: "ledger" }), TypeError);
  }
});

test("model key MCP handoffs never carry billing or a pasted value", async () => {
  const { botKey, botEnvironmentStatus, botEnvironmentDisconnect } = await import("../packages/sdk/index.js");
  const scope = { bot: "builder", environment: "dev" };
  const input = { ...scope, billing: "openrouter-key", secret: "test-only" };
  assert.deepEqual(botKey.call(body => body, input), { op: "key", ...input });
  assert.deepEqual(botKey.mcp(input).arguments.args.bot_run, { op: "key", ...scope });
  assert.deepEqual(botEnvironmentStatus.mcp(input).arguments.args.bot_run, { op: "environment-status", ...scope });
  const ask = { ...input, harness: "openrouter" };
  assert.deepEqual(botEnvironmentDisconnect.mcp(ask).arguments.args.bot_run, { op: "environment-disconnect", ...scope, harness: "openrouter" });
});

test("the SDK carries instruction consent for a single approval through both transports", async () => {
  const { botLoginsApprove, botLoginsWithdraw, botLoginsStatus } = await import("../packages/sdk/index.js");
  const input = { bot: "builder", version: "a".repeat(64), keepInstructions: true };
  const expected = { op: "logins-approve", ...input };
  assert.deepEqual(botLoginsApprove.call(value => value, input), expected);
  assert.deepEqual(botLoginsApprove.mcp(input).arguments.args.bot_run, expected);
  assert.throws(() => botLoginsApprove.mcp({ ...input, all: true }), TypeError);
  assert.throws(() => botLoginsApprove.mcp({ ...input, keepInstructions: false }), TypeError);
  for (const binding of [botLoginsWithdraw, botLoginsStatus]) {
    assert.throws(() => binding.mcp({ bot: input.bot, keepInstructions: true }), TypeError);
  }
});

test("SDK preserves explicit shared approval and withdrawal only", async () => {
  const { botLoginsApprove, botLoginsWithdraw, botRestart } = await import("../packages/sdk/index.js");
  const input = { bot: "builder", all: true };
  assert.equal(botLoginsApprove.mcp({ ...input, version: "v" }).arguments.args.bot_run.all, true);
  assert.equal(botLoginsWithdraw.mcp(input).arguments.args.bot_run.all, true);
  assert.throws(() => botRestart.mcp(input), TypeError);
  assert.throws(() => botLoginsWithdraw.mcp({ ...input, all: "true" }), TypeError);
});

test("new aggregate selectors and missing registered aggregates break the gate", () => {
  const definitions = structuredClone(baseToolDefinitions());
  const field = definitions.find(d => d.name === "list_notes").inputSchema.properties.query.properties.aggregate;
  field.properties.op.enum.push("join");
  assert.throws(() => inspectSdk({ entries: inventory(definitions) }), /unregistered SDK entry: tool:list_notes.query.aggregate.join/);
  field.properties.op.enum = ["sum", "avg", "min", "max"];
  assert.throws(() => inspectSdk({ entries: inventory(definitions) }), /missing tool:list_notes.query.aggregate.count/);
});

test("moving a workspace to a server sends only what its step takes", () => {
  const send = (path, body) => ({ path, body });
  const at = { machineId: "mch_1", hosted: "ws_1" };
  assert.deepEqual(hostOnServer.call(send, { ...at, op: "move", move: "step", to: "cloud", approval: undefined }), { path: "/machines/app/host", body: { ...at, op: "move", move: "step", to: "cloud" } });
  for (const wrong of [{ ...at, op: "leave" }, { ...at, op: "finish" }, { ...at, op: "move" }, { ...at, op: "begin", answer: "x" }, { ...at, op: "move", move: "step", command: "x" }, { hosted: "ws_1", op: "begin" }]) assert.throws(() => hostOnServer.request(wrong), TypeError);
});

test("the mobile operations entry shares registered bindings without importing the data client", async () => {
  const ops = await import("../packages/sdk/operations.js");
  const data = await import("../packages/sdk/data.js");
  const root = await import("../packages/sdk/index.js");
  assert.equal(typeof data.createDataClient, "function");
  assert.equal(data.createDataClient, root.createDataClient);
  assert.equal("createDataClient" in ops, false);
  assert.equal("defineAction" in ops, false);
  for (const { client: [, symbol, method] } of sdkBindings) {
    assert.equal(ops[symbol], root[symbol]);
    const call = 'import { ' + symbol + ' } from "@context/sdk/operations"; ' + symbol + "." + method + "()";
    assert.ok(callsSdk("app.ts", call, symbol, method));
  }
  assert.equal(callsSdk("app.ts", 'import { defineAction } from "@context/sdk/operations"; defineAction.call()', "defineAction", "call"), false);
  // Metro follows static re-exports too. An unexported client imported by
  // queryNotes.js still ships on first load, even when nobody constructs it.
  const files = new Set([new URL("../packages/sdk/operations.js", import.meta.url).href]);
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(new URL(file), "utf8"), ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
    for (const statement of source.statements) {
      const name = statement.moduleSpecifier?.text;
      if (name?.startsWith("./")) files.add(new URL(name, file).href);
    }
  }
  assert.ok(files.has(new URL("../packages/sdk/queryNotes.js", import.meta.url).href));
  for (const file of files) assert.doesNotMatch(file, /\/(dataClient|data|index|diagnoseProject)\.js$/);
});

test("exact note reads use the signed-in route and preserve the same Markdown addresses on MCP", () => {
  const send = (path, body) => ({ path, body });
  const path = "tasks/start.md";
  const paths = [path, "team/about.md"];
  const single = readNote.call(send, { path, peek: true, workspaceId: "other" });
  assert.deepEqual(single, { path: NOTE_READ_PATH, body: { path, peek: true } });
  assert.deepEqual(readNote.call(send, { path, background: true }).body, { path, background: true });
  assert.deepEqual(readNotes.call(send, { paths, plain: true }), { path: NOTE_READ_MANY_PATH, body: { paths, plain: true } });
  for (const [operation, input, tool] of [[readNote, { path }, "read_note"], [readNotes, { paths }, "read_notes"]]) {
    const routed = translateFetch(operation.mcp(input).arguments);
    assert.equal(routed.name, tool);
    assert.deepEqual(routed.arguments, input);
    assert.ok(!legacy.includes("tool:" + tool));
    assert.throws(() => inspectSdk({ entries: inventory().filter(key => key !== "route:" + operation.path) }), /missing route/);
  }
});

test("invalid exact read requests do not send, and MCP never interprets a local path as another operation", () => {
  const send = () => assert.fail("invalid request sent");
  const path = "tasks/a.md";
  for (const bad of ["", "../notes.md", "a/../b.md", "x\0a.md"]) {
    assert.throws(() => readNote.call(send, { path: bad }), TypeError);
    assert.throws(() => readNotes.call(send, { paths: [path, bad] }), TypeError);
  }
  assert.throws(() => readNote.call(send, { path, peek: true, background: true }), TypeError);
  assert.throws(() => readNotes.call(send, { paths: [] }), TypeError);
  assert.throws(() => readNotes.call(send, { paths: Array(READ_MANY_PATHS + 1).fill(path) }), TypeError);
  assert.equal(readNotes.request({ paths: Array(READ_MANY_PATHS).fill(path) }).paths.length, READ_MANY_PATHS);
  for (const bad of ["@other/a.md", "a.MD", "calendar:folder.md", "a.md#b.md", "a/"]) {
    assert.throws(() => readNote.mcp({ path: bad }), TypeError);
    assert.throws(() => readNotes.mcp({ paths: [bad] }), TypeError);
  }
});

test("a moved file is held to its old self, and a copy, an edit or a new file is not a move", () => {
  const status = ["M", "a.ts", "R094", "old/b.ts", "new/b.ts", "A", "c.ts", "C100", "d.ts", "e.ts", "R100", "old/f.ts", "new/f.ts", ""].join("\0");
  assert.deepEqual([...movedFrom(status)], [["new/b.ts", "old/b.ts"], ["new/f.ts", "old/f.ts"]]);
  assert.deepEqual([...movedFrom("")], []);
});

/** Every later move of an app rests on this: moving a file can never raise the number of direct calls in the repository. */
test("a rename carries its direct calls once: a copy, a second new file or an added call is refused", () => {
  const from = "apps/mobile/features/meetings/ask.ts", to = "apps/mobile/features/recordings/ask.ts", other = "apps/mobile/features/voice/ask.ts";
  const text = Array.from({ length: 30 }, (_, line) => `export const line${line} = ${line};`).join("\n") + "\nuseQuery(api.answer, {});\n";
  const here = process.cwd();
  const after = (change, had = { [from]: text }) => {
    const root = mkdtempSync(join(tmpdir(), "sdk-guard-"));
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" });
    const put = (path, body) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), body); };
    git("init", "-q");
    for (const [path, body] of Object.entries(had)) put(path, body);
    git("add", "-A");
    git("commit", "-qm", "before");
    const base = git("rev-parse", "HEAD").trim();
    change(put, path => rmSync(join(root, path)));
    git("add", "-A");
    try {
      process.chdir(root);
      checkClients(base);
      return "passes";
    } catch (error) {
      return /new direct call/.test(error.message) ? "refused" : error.message;
    } finally {
      process.chdir(here);
      rmSync(root, { recursive: true });
    }
  };
  assert.equal(after((put, drop) => { drop(from); put(to, text); }), "passes", "a plain move");
  assert.equal(after((put, drop) => { drop(from); put(to, text + "// moved\n"); }), "passes", "a move with an edit");
  assert.equal(after((put, drop) => { drop(from); put(to, text + "useQuery(api.other, {});\n"); }), "refused", "a move that adds a call");
  assert.equal(after((put, drop) => { drop(from); put(to, text + "useQuery(api.answer, {});\n"); }), "refused", "a move that asks the same twice");
  assert.equal(after(put => put(to, text)), "refused", "a copy, with the old one left in place");
  assert.equal(after((put, drop) => { drop(from); put(to, text); put(other, text); }), "refused", "one old file as two new ones");
  assert.equal(after((put, drop) => { drop(from); put(to, text); put(other, text + "// two\n"); }), "refused", "one old file as two, one edited");

  // A call that names its server function, in a file that was there before, through git as CI reads it.
  const asks = "useAction(api.functions.files.readNoteImage);\n", host = "apps/mobile/features/console/host.ts", shared = "packages/shared/x.ts";
  const plain = text.replace("useQuery(api.answer, {});\n", ""), had = { [from]: plain + asks, [host]: "export const a = 1;\n" };
  assert.equal(after((put, drop) => { drop(from); put(host, asks); }, had), "passes", "its file is deleted, another takes it");
  assert.equal(after(put => { put(from, plain); put(host, asks); }, had), "passes", "its file gives it up, another takes it");
  assert.equal(after((put, drop) => { drop(from); put(to, plain + asks); put(host, asks); }, had), "refused", "its file moves with it, and another takes it too");
  assert.equal(after(put => { put(from, plain); put(shared, asks); put(host, asks); }, had), "refused", "it went to a file the guard doesn't hold, and to another");
  assert.equal(after(put => { put(from, plain); put(host, asks + 'fetch("/new");\n'); }, had), "refused", "a new call comes with it");
});

test("a call that names its server function may change files, one for one", () => {
  const asks = 'useAction(api.functions.files.readNoteImage)', file = (path, before, after) => ({ path, before, after });
  const added = (...changes) => gained(changes).map(({ path, call }) => path + " " + call);
  assert.deepEqual(added(file("screen.ts", [asks], []), file("host.ts", [], [asks])), [], "one file gives it up, another takes it");
  assert.deepEqual(added(file("screen.ts", [asks], [asks]), file("host.ts", [], [asks])), ["host.ts " + asks], "a copy");
  assert.deepEqual(added(file("screen.ts", [asks], []), file("a.ts", [], [asks]), file("b.ts", [], [asks])), ["b.ts " + asks], "one for two");
  assert.deepEqual(added(file("screen.ts", [asks], []), file("host.ts", [], [asks.replace("read", "write")])).length, 1, "another function");
  for (const loose of ["fetch(url)", 'fetch("/files/a")', "useQuery(query)", "useQuery(api[name])", "ask:files.read"]) {
    assert.equal(added(file("screen.ts", [loose], []), file("host.ts", [], [loose])).length, 1, loose + " doesn't say what it asks, so it stays where it is");
  }
});

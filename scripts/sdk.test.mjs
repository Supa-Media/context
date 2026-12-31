import { strict as assert } from "node:assert";
import { test } from "node:test";
import { defineAction } from "../packages/sdk/index.js";
import { queryNotes } from "../packages/sdk/operations.js";
import { translateV2Params } from "../apps/mcp/src/tools/v2/translate.js";
import { validateArguments } from "../apps/mcp/src/toolArguments.js";
import { authoritySchema } from "../apps/mcp/src/tools/schemas/projectAuthority.js";

// A fixture for the next route migration. The live chart remains on its existing path.
const chart = defineAction({
  id: "organization.chart",
  description: "Read the organization chart and the caller's visible positions and reviews.",
  path: "/files/project-authority",
  action: "chart",
  agent: { family: "manage", name: "project_authority", tool: "project_authority" },
  fields: {
    position: { type: "string", minLength: 1, maxLength: 512 },
    offset: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    seats: { type: "boolean" },
  },
});

test("one chart definition makes both requests, without credentials or workspace selection", async () => {
  const input = { position: "p", offset: 0, seats: true };
  const args = { action: "chart", ...input };
  const result = await chart.call((path, body) => ({ path, body }), input);
  assert.deepEqual(result, { path: "/files/project-authority", body: args });
  const mcp = chart.mcp(input);
  assert.deepEqual(mcp, { name: "manage", arguments: { action: "project_authority", args } });
  const { params } = translateV2Params(mcp, { env: { CONTEXT_AUTHORITY_PREVIEW: "on" } });
  assert.deepEqual(params, { name: "project_authority", arguments: args });
  assert.equal(Boolean(validateArguments(authoritySchema, args)), false);
});

test("invalid SDK input cannot choose a different action or reach the caller's transport", () => {
  for (const input of [null, [], { seats: "yes" }, { offset: -1 }, { offset: 1.5 }, { position: "" },
    { action: "configure" }, { workspaceId: "other" }, { grantId: "other" }, { toString: 1 }]) {
    assert.throws(() => chart.call(() => assert.fail("sent"), input), TypeError);
    assert.throws(() => chart.mcp(input), TypeError);
  }
});

test("each action requires either an agent mapping or an explicit human handoff", () => {
  const base = { id: "example.confirm", description: "Confirm.", path: "/confirm", action: "confirm", fields: {} };
  assert.throws(() => defineAction(base), TypeError);
  assert.throws(() => defineAction({ ...base, handoff: " " }), TypeError);
  const human = defineAction({ ...base, handoff: "Open Settings to confirm." });
  assert.equal(human.mcp, undefined);
  assert.throws(() => defineAction({ ...base, handoff: "Open Settings.", agent: chart.agent }), TypeError);
});

import { propertyEdit } from "../packages/sdk/index.js";
import { replaceText } from "../packages/collaboration/src/index.js";
import { callToolForSession } from "../apps/mcp/src/tools/session.js";
import { createMemoryStore } from "../apps/mcp/test/gmailSync/fixtures.mjs";
import { withServedTree } from "../apps/mcp/test/servedTree.mjs";
import { withPrivacyAuthority } from "../apps/mcp/src/store/privacyAuthority.js";

function selectedRow(store) {
  store.capabilities.conditionalCreate = true;
  Object.assign(store, {
    noteIdAt: async () => "row-plan",
    oneWrite: () => store,
    replaceInObject: async (path, input) => ({ served: true, result: await replaceText(store, path, input) }),
  });
}

test("MCP write.save takes the SDK patch with a live etag through the same grant checks", async () => {
  const path = "projects/site/about.md";
  const raw = createMemoryStore();
  await raw.put(path, "---\nstatus: 'active'\n---\n# Keep me");
  const store = withPrivacyAuthority(withServedTree(raw), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] },
  });
  selectedRow(store);
  const reader = { workspaceSlug: "demo", workspaceId: "w", actorUserId: "a", actorClientId: "example", scopes: ["context:read"] };
  const editor = { ...reader, scopes: ["context:read", "context:write"] };
  const read = () => callToolForSession({ name: "read_note", arguments: { path } }, store, reader);
  const first = (await read()).content[0].text;
  const version = /^etag: (\S+)$/m.exec(first)?.[1];
  assert.ok(version, first);
  const unchanged = await callToolForSession(propertyEdit.mcp(path, version, [["status", "active"]]), store, editor);
  assert.match(unchanged.content[0].text, /nothing would change/);
  assert.equal(unchanged.structuredContent?.unchanged, true);
  assert.ok(!unchanged.isError);
  assert.equal((await read()).content[0].text, first);
  const cmd = propertyEdit.mcp(path, version, [["status", "done"]]);
  assert.ok((await callToolForSession(cmd, store, reader)).isError);
  cmd.arguments.args.mailbox = "test-mailbox";
  const changed = await callToolForSession(cmd, store, editor);
  assert.ok(!changed.isError, changed.content[0].text);
  assert.match((await read()).content[0].text, /status: done\n---\n# Keep me/);
  assert.ok((await callToolForSession(cmd, store, editor)).isError);
});

test("patches cannot discard an unsupported block, nested configuration, or ambiguous duplicate key", () => {
  for (const lines of ["team:\n  owner: Bo", "team: {owner: Bo}", "team: |\n  a\n  b", "team: a\nteam: b",
    "team:\n  - name: Bo", "team:\n  - Bo\n\n  - Alex", "team:\n  # comment\n  owner: Bo"]) {
    const source = "---\n" + lines + "\n---\n# Keep";
    assert.ok(propertyEdit.apply(source, [["team", "new"]]).error, lines);
  }
  const source = "---\nteam:\n  - Bo\n  - Alex\n---\n# Keep";
  assert.deepEqual(propertyEdit.apply(source, [["team", ["new"]]]), { text: "---\nteam: [new]\n---\n# Keep" });
  for (const value of [false, 42, {}, ["a", 3]]) assert.ok(propertyEdit.apply(source, [["team", value]]).error);
});

test("SDK edits preserve unrelated line endings and refuse unsafe list values or comments", () => {
  const text = "---\r\nstatus: active\r\n---\r\nbody\nlast\r\n";
  assert.deepEqual(propertyEdit.apply(text, [["status", "done"]]), { text: text.replace("active", "done") });
  for (const line of ["[a, {name: Bo}]", "[a, [b, c]]", "active # keep", '"active"#keep', "'go'#keep", '\n  - "go"#keep', "\n  - A\n    - B", "\n  - A\n  - - B", "\n  - A # keep"]) {
    assert.ok(propertyEdit.apply("---\nteam: " + line + "\n---", [["team", "public"]]).error, line);
  }
  for (const next of [["one", "{nested: key}"], ["a", "item: a"], [" A"], "x\u2028y", ["x\u2029y"], "  X\n", "\n", ["X\t"]]) {
    assert.ok(propertyEdit.apply(text, [["status", next]]).error, String(next));
  }
});

test("SDK edits cannot change encryption, system identifiers or automatic dates", async () => {
  const { MARKER_KEY, KEY_MARKER_KEY } = await import("../apps/mcp/src/encryption/primitives.js");
  for (const key of [MARKER_KEY, KEY_MARKER_KEY, "Id", "pos", "modified", "created_at", "date_modified", "updated"]) {
    assert.ok(propertyEdit.apply("# Plaintext", [[key, "v1"]]).error, key);
  }
});

test("removing a property cannot treat a body separator as an opening fence", () => {
  const body = "---  \nstatus: This paragraph is body text\n---\n# Keep me";
  assert.ok(propertyEdit.apply(body, [["status", null]]).error);
});

test("a local draft and an MCP patch agree on batch and key limits", () => {
  for (const changes of [[], Array.from({ length: 33 }, (_, i) => ["k" + i, "text"]), [["a".repeat(129), "text"]]]) {
    assert.ok(propertyEdit.apply("# Draft", changes).error);
    assert.throws(() => propertyEdit.mcp("note.md", "e1", changes), TypeError);
  }
  const changes = Array.from({ length: 32 }, (_, i) => ["k" + i, "text"]);
  assert.ok(propertyEdit.apply("# Draft", changes).text);
  assert.equal(propertyEdit.mcp("note.md", "e1", changes).arguments.args.properties.length, 32);
});

test("MCP refuses a property patch on a store without conditional writes", async () => {
  const path = "projects/site/about.md";
  const raw = createMemoryStore({ conditionalWrite: false });
  const text = "---\nstatus: active\n---\n# Keep me";
  await raw.put(path, text);
  const store = withPrivacyAuthority(withServedTree(raw), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] },
  });
  selectedRow(store);
  const editor = { workspaceSlug: "demo", workspaceId: "w", actorUserId: "a", actorClientId: "example", scopes: ["context:read", "context:write"] };
  const read = () => callToolForSession({ name: "read_note", arguments: { path } }, store, editor);
  const before = (await read()).content[0].text;
  const version = /^etag: (\S+)$/m.exec(before)?.[1];
  assert.ok(version);
  const result = await callToolForSession(propertyEdit.mcp(path, version, [["status", "done"]]), store, editor);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /conditional writes/);
  assert.equal((await read()).content[0].text, before);
});

test("cell edits leave ambiguous front matter line endings to the Markdown editor", () => {
  for (const breakChar of ["\r", "\u0085", "\u2028", "\u2029"]) {
    const text = "---\nstatus: active" + breakChar + "owner: Maya\n---\n# Keep me";
    for (const value of ["done", null]) assert.ok(propertyEdit.apply(text, [["status", value]]).error);
  }
  const note = "---\r\nstatus: active\r\nowner: Maya\r\n---\n# Keep\rme";
  assert.deepEqual(propertyEdit.apply(note, [["status", "done"]]), { text: note.replace("active", "done") });
});

test("a scalar edit or clear cannot replace a list, including an owner group on a board", () => {
  for (const team of ["[Ada, Bea]", "[Ada]", "[]", "\n  - Ada\n  - Bea"]) {
    const source = "---\nowner: " + team + "\n---\n# Team";
    for (const value of ["Cal", null]) assert.ok(propertyEdit.apply(source, [["owner", value]]).error);
    for (const list of [["Ada", "Cal"], []]) {
      assert.equal(propertyEdit.apply(source, [["owner", list]]).text, "---\nowner: [" + list.join(", ") + "]\n---\n# Team");
    }
  }
});

test("a YAML end marker never lets a property patch reach body text", () => {
  for (const ending of ["...", "...  ", "... # end"]) {
    const text = "---\ntitle: Project\n" + ending + "\n\nstatus: Keep this sentence\n\n---\n# Next";
    for (const value of ["done", null]) assert.ok(propertyEdit.apply(text, [["status", value]]).error);
  }
});

test("an editor closing delimiter cannot expose body text to a property patch", () => {
  for (const marker of ["--- # end", "----", "---end", "---\t# comment", "...", "... # end"]) {
    for (const eol of ["\n", "\r\n"]) {
      const note = ["---", "title: Plan", marker, "", "status: Keep this sentence", "", "---", "# Next"].join(eol);
      for (const value of ["done", null]) assert.ok(propertyEdit.apply(note, [["status", value]]).error, marker);
    }
  }
  for (const opening of ["--- # header", "----", "---  "]) {
    const text = opening + "\nstatus: Keep this sentence\n---\n# Next";
    for (const change of [["status", "done"], ["status", null], ["owner", "Joe"]]) {
      assert.ok(propertyEdit.apply(text, [change]).error);
    }
  }
  const plain = "\uFEFF---\r\nstatus: planned\r\n---\r\n--- # horizontal rule\nstatus: Keep this sentence";
  assert.equal(propertyEdit.apply(plain, [["status", "done"]]).text, plain.replace("planned", "done"));
});

test("a composed list save replays exactly one permitted scalar change", () => {
  const body = "---\nid: PROJ-12\npos: pos-5\nstatus: active\nowner: [Alex, Sam]\n---\n# Plan";
  for (const patch of [["status", "done"], ["status", null], ["price", "12"]]) {
    const { text } = propertyEdit.apply(body, [patch]);
    assert.ok(propertyEdit.matchesCell(body, text));
    for (const extra of [text.replace("pos-5", "pos-6"), text.replace("id: PROJ-12\n", ""), text + "!"]) {
      assert.equal(propertyEdit.matchesCell(body, extra), false);
    }
  }
  assert.equal(propertyEdit.matchesCell(body, body.replace("[Alex, Sam]", "[Alex]")), false);
  assert.equal(propertyEdit.matchesCell(body, body.replace("pos-5", "pos-9")), false);
});

test("the lightweight SDK shares every data export with the full SDK", async () => {
  const data = await import("../packages/sdk/data.js");
  const root = await import("../packages/sdk/index.js");
  const { createRecordingSDK, readNoteDirectory, ...actions } = root;
  assert.equal(typeof createRecordingSDK, "function");
  assert.equal(typeof readNoteDirectory, "function");
  assert.deepEqual({ ...data }, actions);
});

test("a repeated SDK patch preserves the Markdown bytes, including scalar quotes and block lists", () => {
  const before = "---\r\nstatus: 'done'\r\npeople:\r\n  - Ana\r\n  - Bo\r\n---\r\n# Keep";
  const same = [["status", "done"], ["people", ["Ana", "Bo"]], ["absent", null]];
  assert.deepEqual(propertyEdit.apply(before, same), { text: before });
  assert.deepEqual(propertyEdit.apply(before, [...same, ["owner", "Ada"]]), {
    text: before.replace("Bo\r\n", "Bo\r\nowner: Ada\r\n"),
  });
  assert.ok(propertyEdit.apply("---\nstatus: done # keep\n---", [["status", "done"]]).error);
  assert.ok(propertyEdit.apply(before, [["people", "Ana"]]).error);
});

test("strict website values that must be bare still normalize on an edit", () => {
  const input = '---\ndraft: "false"\nnav: "3"\nbase: on\n---\nBody';
  assert.deepEqual(propertyEdit.apply(input, [["draft", "false"], ["nav", "3"], ["base", "on"]]),
    { text: "---\ndraft: false\nnav: 3\nbase: on\n---\nBody" });
});

test("a folder query is the same one from the SDK's route and through an assistant's fetch", () => {
  const input = { app: "demo", folder: "work/items", limit: 100, select: ["id", "owner"], diagnose: true, cursor: "1." + "a".repeat(64) };
  const { params } = translateV2Params(queryNotes.mcp(input), { env: {} });
  assert.deepEqual(params, { name: "list_notes", arguments: { prefix: "work/items", query: queryNotes.request(input).query } });
});

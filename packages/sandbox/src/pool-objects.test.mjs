import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import creditRest from "../../shared/src/models/creditRest.cjs";
import texStoreWire from "../../shared/src/texContract/texStoreWire.cjs";
import {
  MAX_NAME_BYTES, OBJECTS_VERSIONS, WHOLE_NAMES, bundleExports, objectsEnv, ownState, parseSharedName, previewObjectsClass, sharedName,
} from "./pool/objects.mjs";

/** A namespace as the runtime hands it: ids by name, and a stub that says which name it was asked for. */
function fakeNamespace(label) {
  const asked = [];
  return {
    asked,
    idFromName(name) {
      return { name, toString: () => `${label}:${Buffer.from(name).toString("hex")}`, equals: (other) => other?.name === name };
    },
    get(id, options) {
      asked.push({ name: id.name, options });
      return { name: id.name };
    },
    idFromString(text) {
      return { toString: () => text };
    },
    newUniqueId() {
      return { toString: () => "unique" };
    },
  };
}

const marked = (extra = {}) => ({ PREVIEW_OBJECTS: "v1", ...extra });

test("a kind and a name make one name, and only such a name reads back", () => {
  assert.equal(sharedName("WorkspaceStore", "workspace:w1"), "WorkspaceStore\u001fworkspace:w1");
  assert.deepEqual(parseSharedName("WorkspaceStore\u001fworkspace:w1"), { kind: "WorkspaceStore", name: "workspace:w1" });
  for (const bare of ["workspace:w1", "", "\u001fname", "Kind\u001f", "bad kind\u001fname", "9Kind\u001fname", undefined, null, 7]) {
    assert.equal(parseSharedName(bare), null);
  }
  for (const kind of ["", "a b", "Tex\u001fStore", "9a", undefined]) assert.throws(() => sharedName(kind, "n"), TypeError);
  for (const name of ["", undefined, null, 7]) assert.throws(() => sharedName("TexStore", name), TypeError);
});

test("a name carrying another kind's prefix stays inside its own kind", () => {
  const forged = "WorkspaceStore\u001fworkspace:w1";
  assert.deepEqual(parseSharedName(sharedName("DataSync", forged)), { kind: "DataSync", name: forged });
});

test("a name the runtime would not hand to the object is refused where it is made", () => {
  const longest = "x".repeat(MAX_NAME_BYTES - "TexStore\u001f".length);
  assert.equal(sharedName("TexStore", longest).length, MAX_NAME_BYTES);
  assert.throws(() => sharedName("TexStore", `${longest}x`), RangeError);
  assert.throws(() => sharedName("TexStore", "é".repeat(600)), RangeError, "bytes, not characters");
});

test("an env the trusted deploy did not mark is left exactly as it is", () => {
  const env = { WORKSPACE_STORE: fakeNamespace("w") };
  assert.equal(objectsEnv(env), env);
  for (const marker of ["v3", "", "constructor", 1]) assert.equal(objectsEnv({ ...env, PREVIEW_OBJECTS: marker }).WORKSPACE_STORE, env.WORKSPACE_STORE);
  assert.equal(objectsEnv(null), null);
});

test("each shared binding reaches only its own kind, in one namespace", () => {
  const real = fakeNamespace("one");
  const env = marked({ WORKSPACE_STORE: real, TEX_STORE: real, DATA_SYNC: real, SEARCH_BENCH: real, OTHER: fakeNamespace("other"), SECRET: "s" });
  const laid = objectsEnv(env);
  assert.notEqual(laid, env);
  assert.equal(env.WORKSPACE_STORE, real, "the env handed in is not changed");
  assert.equal(laid.OTHER, env.OTHER);
  assert.equal(laid.SECRET, "s");
  assert.equal(objectsEnv(env), laid, "one env is laid over once");
  assert.equal(objectsEnv(laid), laid);

  const seen = new Set();
  for (const [binding, kind] of Object.entries(OBJECTS_VERSIONS.v1.kinds)) {
    const namespace = laid[binding];
    const id = namespace.idFromName("workspace:w1");
    assert.equal(id.name, "workspace:w1", "the caller sees the name it asked for");
    namespace.get(id, { locationHint: "enam" });
    assert.deepEqual(real.asked.at(-1), { name: `${kind}\u001fworkspace:w1`, options: { locationHint: "enam" } });
    seen.add(String(id));
  }
  assert.equal(seen.size, 4, "the same name under four kinds is four objects");
});

test("the second layout reaches thirteen kinds in one namespace, and the first leaves the nine others alone", () => {
  const real = fakeNamespace("one");
  const bound = Object.fromEntries(Object.keys(OBJECTS_VERSIONS.v2.kinds).map((binding) => [binding, real]));
  const laid = objectsEnv(marked({ ...bound, PREVIEW_OBJECTS: "v2" }));
  const ids = new Set(Object.keys(bound).map((binding) => String(laid[binding].idFromName("same"))));
  assert.equal(ids.size, 13);
  const first = objectsEnv(marked(bound));
  for (const binding of Object.keys(bound)) assert.equal(first[binding] === real, !Object.hasOwn(OBJECTS_VERSIONS.v1.kinds, binding), binding);
});

test("the credit rest's one object keeps its whole name, and no other kind can reach it", () => {
  const name = creditRest.CREDIT_REST_OBJECT;
  assert.deepEqual(WHOLE_NAMES, { [name]: "CreditRest" }, "Tex's Worker reaches the object by this name");
  assert.equal(sharedName("CreditRest", name), name);
  assert.deepEqual(parseSharedName(name), { kind: "CreditRest", name });
  assert.equal(sharedName("CreditRest", "another"), "CreditRest\u001fanother");
  for (const kind of Object.values(OBJECTS_VERSIONS.v2.kinds).filter((each) => each !== "CreditRest")) {
    assert.equal(parseSharedName(sharedName(kind, name)).kind, kind);
  }
});

test("a stand-in hands out no object by id text, with no name, or by another binding's id", () => {
  const real = fakeNamespace("one");
  const laid = objectsEnv(marked({ WORKSPACE_STORE: real, TEX_STORE: real, DATA_SYNC: real, SEARCH_BENCH: real }));
  const workspace = laid.WORKSPACE_STORE;
  assert.throws(() => workspace.idFromString("a".repeat(64)), TypeError);
  assert.throws(() => workspace.newUniqueId(), TypeError);
  assert.throws(() => workspace.jurisdiction("eu"), TypeError);
  assert.throws(() => workspace.get(real.idFromName("TexStore\u001fperson:p1")), TypeError, "a raw id of the real namespace");
  assert.throws(() => workspace.get(laid.TEX_STORE.idFromName("person:p1")), TypeError, "another kind's id");
  assert.throws(() => workspace.get("TexStore\u001fperson:p1"), TypeError);
  assert.throws(() => workspace.get(null), TypeError);
  assert.equal(real.asked.length, 0, "nothing reached the namespace");
  const id = workspace.idFromName("workspace:w1");
  assert.ok(id.equals(workspace.idFromName("workspace:w1")));
  assert.ok(!id.equals(laid.TEX_STORE.idFromName("workspace:w1")));
  // The gateway times a namespace through a Proxy (`watchObjects`): a stand-in must work under one.
  const watched = new Proxy(workspace, { get: (target, prop) => (typeof target[prop] === "function" ? target[prop].bind(target) : target[prop]) });
  watched.get(watched.idFromName("workspace:w2"));
  assert.equal(real.asked.at(-1).name, "WorkspaceStore\u001fworkspace:w2");
});

const state = (name) => ({ id: { name, toString: () => "id" }, aborted: [], abort(reason) { this.aborted.push(reason); } });

function classes() {
  const made = [];
  const kind = (label) => class {
    constructor(st, env) {
      this.label = label;
      this.state = st;
      this.env = env;
      made.push(this);
    }
    async fetch() {
      return new Response(label);
    }
  };
  class Sockets extends kind("WorkspaceStore") {
    async alarm(info) {
      this.alarmed = info ?? true;
    }
    async webSocketMessage(ws, raw) {
      ws.got = ["message", this.label, raw];
    }
    async webSocketClose(ws, code) {
      ws.got = ["close", this.label, code];
    }
    async webSocketError(ws, error) {
      ws.got = ["error", this.label, error];
    }
  }
  return { made, classes: { WorkspaceStore: Sockets, TexStore: kind("TexStore"), DataSync: kind("DataSync") } };
}

test("an object runs its name's kind, on an env laid over, and no other", async () => {
  const { made, classes: kinds } = classes();
  const Objects = previewObjectsClass(kinds);
  const real = fakeNamespace("one");
  const env = marked({ WORKSPACE_STORE: real, TEX_STORE: real });

  const workspace = new Objects(state("WorkspaceStore\u001fworkspace:w1"), env);
  assert.equal(await (await workspace.fetch(new Request("https://x/"))).text(), "WorkspaceStore");
  const tex = new Objects(state("TexStore\u001fworkspace:w1"), env);
  assert.equal(await (await tex.fetch(new Request("https://x/"))).text(), "TexStore");
  assert.equal(made.length, 2);
  // The kind's own code reaches other objects through the stand-ins too.
  made[1].env.WORKSPACE_STORE.get(made[1].env.WORKSPACE_STORE.idFromName("workspace:w9"));
  assert.equal(real.asked.at(-1).name, "WorkspaceStore\u001fworkspace:w9");

  await workspace.alarm({ retryCount: 1 });
  assert.deepEqual(Objects.innerOf(workspace).alarmed, { retryCount: 1 });
  await tex.alarm();
  const ws = {};
  await workspace.webSocketMessage(ws, "hi");
  assert.deepEqual(ws.got, ["message", "WorkspaceStore", "hi"]);
  await workspace.webSocketClose(ws, 1000, "bye", true);
  assert.deepEqual(ws.got, ["close", "WorkspaceStore", 1000]);
  await workspace.webSocketError(ws, "boom");
  assert.deepEqual(ws.got, ["error", "WorkspaceStore", "boom"]);
  await tex.webSocketMessage(ws, "ignored by a kind with no sockets");
  assert.deepEqual(ws.got, ["error", "WorkspaceStore", "boom"]);
});

test("an object with no kind in its name runs nothing and is dropped", async () => {
  const { made, classes: kinds } = classes();
  const Objects = previewObjectsClass(kinds);
  for (const name of [undefined, "workspace:w1", "Unknown\u001fworkspace:w1", "SearchBench\u001fx", "\u001fx"]) {
    const st = state(name);
    const object = new Objects(st, marked());
    assert.equal(Objects.innerOf(object), null);
    assert.equal((await object.fetch(new Request("https://x/"))).status, 404);
    await assert.rejects(object.alarm());
    const ws = { close(code) { this.closed = code; } };
    await object.webSocketMessage(ws, "hi");
    assert.equal(ws.closed, 1011);
    assert.equal(st.aborted.length, 3, "dropped from memory each time");
  }
  assert.equal(made.length, 0, "no kind's code ran");
});

test("a kind's own class sees its own name, and the runtime's state otherwise", async () => {
  // As the bot's store does it: a call is answered only when the object is named for its owner.
  const { BotStore } = await import("../../../apps/mcp/src/botStore.js");
  class Runtime {
    #stored = "kept";
    id = { name: "BotStore\u001fbot:w1:b1", toString: () => "id-text", equals: (other) => other === "same" };
    get storage() {
      return this.#stored;
    }
    waitUntil(work) {
      return [this.#stored, work];
    }
  }
  const given = ownState(new Runtime(), "bot:w1:b1");
  assert.equal(given.id.name, "bot:w1:b1");
  assert.equal(`${given.id}`, "id-text");
  assert.ok(given.id.equals(given.id) && given.id.equals("same") && !given.id.equals("other"));
  // The runtime's getters and methods refuse any receiver but the real state, as a private field does.
  assert.equal(given.storage, "kept");
  assert.deepEqual(given.waitUntil("x"), ["kept", "x"]);

  let seen = null;
  const Objects = previewObjectsClass({ BotStore: class extends BotStore {
    constructor(st, env) {
      super(st, env);
      seen = this;
    }
  } });
  const sql = { exec: () => ({ toArray: () => [] }) };
  new Objects({ id: { name: sharedName("BotStore", texStoreWire.placedName("bot:w1:b1")) }, storage: { sql } }, {});
  assert.equal(seen.belongsTo("bot:w1:b1"), true, "its own bot");
  assert.equal(seen.belongsTo("bot:w1:b2"), false, "another bot's");
});

test("the class is made only from kinds a name can carry", () => {
  assert.throws(() => previewObjectsClass({ "Bad Kind": class {} }), TypeError);
  assert.throws(() => previewObjectsClass({ TexStore: undefined }), TypeError);
});

test("a bundle's exports are read from its closing export list", () => {
  const text = 'var x = "export { Fake };";\nexport {\n  DataSync2 as DataSync,\n  PreviewObjects,\n  index_default as default\n};\n//# sourceMappingURL=index.js.map\n';
  assert.deepEqual([...bundleExports(text)].sort(), ["DataSync", "PreviewObjects", "default"]);
  assert.ok(!bundleExports('const s = `\n  export { PreviewObjects }`;\nexport {\n  PreviewObjects2 as Other\n};\n').has("PreviewObjects"));
  assert.equal(bundleExports(undefined).size, 0);
});

test("the preview's entry has every door and class the gateway's own has", () => {
  // Written out one by one there, so a new one is easily left out: the preview then misses it while production has it.
  // `TexBotGate` was, and no message reached a bot on Tex in any preview (SUPA-367).
  const named = (path) => [...readFileSync(new URL(path, import.meta.url), "utf8").matchAll(/^export const ([A-Z][A-Za-z0-9]*) =/gm)].map((match) => match[1]);
  const gateway = named("../../../apps/mcp/src/index.js");
  assert.ok(gateway.includes("TexBotGate") && gateway.includes("WorkspaceStore"), "the gateway's exports were read");
  const preview = new Set(named("./pool/index.js"));
  assert.deepEqual(gateway.filter((name) => !preview.has(name)), []);
});

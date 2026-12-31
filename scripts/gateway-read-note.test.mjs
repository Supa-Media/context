// The preview seed's and staging checks' note read (`gateway-read-note.mjs`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { gatewayLister, gatewayMover, gatewayNoteReader, gatewaySharer } from "./gateway-read-note.mjs";

function world(statuses) {
  const sent = [];
  let minted = 0;
  const client = { action: async () => ({ accessToken: `t${(minted += 1)}`, expiresAt: Date.now() + 300_000 }) };
  const read = gatewayNoteReader("https://gateway.test/mcp", {
    pause: async () => {},
    fetchImpl: async (url, init) => {
      sent.push([url, init.headers.authorization, JSON.parse(init.body)]);
      const status = statuses.shift();
      return { status, json: async () => ({ text: "# Plan\n" }) };
    },
  });
  return { client, read, sent, minted: () => minted };
}

test("reads through the gateway with the persona's own grant, minted once", async () => {
  const w = world([200, 200]);
  assert.equal((await w.read(w.client, { workspaceId: "ws1", path: "index.md" })).text, "# Plan\n");
  await w.read(w.client, { workspaceId: "ws1", path: "b.md" });
  assert.deepEqual(w.sent[0], ["https://gateway.test/files/read", "Bearer t1", { path: "index.md" }]);
  assert.equal(w.minted(), 1);
});

test("a refused grant is minted again, a busy gateway asked again, and a missing note said at once", async () => {
  const w = world([401, 503, 404]);
  await assert.rejects(w.read(w.client, { workspaceId: "ws1", path: "a.md" }), (error) => error.data.code === "FILE_NOT_FOUND");
  assert.deepEqual(w.sent.map((one) => one[1]), ["Bearer t1", "Bearer t2", "Bearer t2"]);
});

test("a gateway that never answers is not a missing note", async () => {
  const w = world([503, 503, 503, 503, 503]);
  await assert.rejects(w.read(w.client, { workspaceId: "ws1", path: "a.md" }), (error) => error.data.code === "STORAGE_UNAVAILABLE");
  assert.equal(w.sent.length, 4);
});

test("a persona outside the pinned workspace reads it with their own grant, by its name; any other is refused", async () => {
  const w = world([200]);
  const refused = Object.assign(new Error("no"), { data: { code: "WORKSPACE_NOT_FOUND" } });
  const client = {
    action: async (_ref, { workspaceId }) => { if (workspaceId !== "own") throw refused; return { accessToken: "tOwn", expiresAt: Date.now() + 300_000 }; },
    query: async () => [{ workspaceId: "own", slug: "beta" }, { workspaceId: "pin", slug: "context-lc", pinned: true }],
  };
  await w.read(client, { workspaceId: "pin", path: "index.md" });
  assert.deepEqual(w.sent[0].slice(0, 2), ["https://gateway.test/@context-lc/files/read", "Bearer tOwn"]);
  await assert.rejects(w.read(client, { workspaceId: "other", path: "index.md" }), (error) => error === refused);
});

test("a folder and every note's path come from the gateway's tree, page after page, with one grant", async () => {
  const { client, minted } = world([]);
  const asked = [];
  const answers = [{ entries: [{ name: "projects" }] }, { paths: ["a.md"], cursor: "a.md" }, { paths: ["b.md"], cursor: null }];
  const list = gatewayLister("https://gateway.test", {
    fetchImpl: async (url, init) => (asked.push([url, JSON.parse(init.body)]), { status: 200, json: async () => answers.shift() }),
  });
  assert.deepEqual(await list.folder(client, { workspaceId: "ws1", path: "" }), [{ name: "projects" }]);
  assert.deepEqual(await list.paths(client, { workspaceId: "ws1" }), ["a.md", "b.md"]);
  assert.deepEqual(asked, [{ folder: "" }, { paths: "notes" }, { paths: "notes", cursor: "a.md" }].map((body) => ["https://gateway.test/files/tree", body]));
  assert.equal(minted(), 1);
});

test("a move and an archive are the gateway's, which names where an archive went", async () => {
  const { client } = world([]);
  const asked = [];
  const move = gatewayMover("https://gateway.test", {
    fetchImpl: async (url, init) => (asked.push([url, JSON.parse(init.body)]), { status: 200, json: async () => ({ kind: "moved", to: "archive/a.md" }) }),
  });
  await move.move(client, { workspaceId: "ws1", from: "a.md", to: "b.md" });
  assert.equal((await move.archive(client, { workspaceId: "ws1", path: "a.md" })).to, "archive/a.md");
  assert.deepEqual(asked, [{ from: "a.md", to: "b.md" }, { from: "a.md", archive: true }].map((body) => ["https://gateway.test/files/move", body]));
});

test("a tier and a whole list go to the gateway's visibility route, without the workspace in the body", async () => {
  const { client } = world([]);
  const asked = [];
  const share = gatewaySharer("https://gateway.test", {
    fetchImpl: async (url, init) => (asked.push([url, JSON.parse(init.body)]), { status: 200, json: async () => ({ kind: "visibility" }) }),
  });
  const tier = { path: "plans", kind: "folder", visibility: "team", accounts: true };
  const list = { path: "a.md", kind: "file", base: "private", grantees: [{ userId: "u1", role: "view" }] };
  await share.tier(client, { workspaceId: "ws1", ...tier });
  await share.list(client, { workspaceId: "ws1", ...list });
  assert.deepEqual(asked, [tier, list].map((body) => ["https://gateway.test/files/visibility", body]));
});

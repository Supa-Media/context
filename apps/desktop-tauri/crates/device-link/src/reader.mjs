// Real gateway handler, WorkspaceStore routing and reader client. The fixture
// replaces Cloudflare's WebSocketPair and account lookup with disposable users.
import assert from "node:assert/strict";
import { WebSocketServer } from "ws";
import { deviceWorld } from "../../../../mcp/test/deviceWorld.mjs";
import { deviceSource } from "../../../../mobile/features/console/shared/deviceSource.ts";

const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
const timer = setTimeout(() => process.exit(1), 60000);
server.on("listening", () => console.log(server.address().port));
server.on("connection", async (ws, req) => {
  assert.equal(req.url, "/device-workspace/socket");
  assert.equal(req.headers.authorization, "Bearer synthetic");
  const headers = Object.fromEntries(
    Object.entries(req.headers).filter(([key]) => key.startsWith("x-")),
  );
  assert.equal(headers["x-device-access"], "edit");
  assert.equal(headers["x-device-mcp"], "allow");
  let facts;
  ws.serializeAttachment = (v) => {
    facts = structuredClone(v);
  };
  ws.deserializeAttachment = () => structuredClone(facts);
  const world = deviceWorld({ pair: () => [{}, ws], timeoutMs: 15000 });
  ws.on("message", (msg) => world.relay.message(ws, msg.toString()));
  ws.on("close", () => world.relay.closed(ws));
  assert.equal((await world.request("socket", { headers })).status, 200);
  if (process.env.CONTEXT_DEVICE_DEMO === "1") {
    clearTimeout(timer);
    const {demo} = await import("./demo.mjs");
    await demo(world);
    ws.close(4403);
    server.close();
    return;
  }
  const client = deviceSource(
    "https://gateway.test/mcp",
    "ws_team",
    async () => "fixture",
    (url, options) =>
      world.request(url.split("/").at(-1), { body: JSON.parse(options.body) }),
  );
  const { signal } = new AbortController();
  const shares = await client.list(signal);
  assert.deepEqual(shares, {
    kind: "shares",
    shares: ["session"],
    editable: ["session"],
  });
  const list = await client.read("session", { op: "list" }, signal);
  assert.equal(list.kind, "entries");
  assert.deepEqual(
    list.entries.map((row) => row.name),
    ["Allowed.md", "Projects"],
  );
  const id = list.entries[0].id;
  const note = await client.read("session", { op: "read", id }, signal);
  assert.equal(note.markdown, "test");
  const hits = await client.read(
    "session",
    { op: "query", text: "test" },
    signal,
  );
  assert.deepEqual(hits.entries, [list.entries[0]]);
  const target = { workspaceId: "ws_team", shareId: "session" };
  const mcp = (name, command) => world.mcp(name, { ...target, command });
  const accessible = await world.mcp("device_shares", {});
  assert.equal(
    accessible.structuredContent.workspaces[0].shares[0].editable,
    true,
  );
  const save = {
    op: "save",
    id,
    expected: note.entry.version,
    markdown: "Saved in Context",
  };
  assert.equal((await client.write("session", save, signal)).kind, "written");
  assert.equal((await mcp("device_write", save)).isError, true);
  const fresh = (await mcp("device_read", { op: "read", id })).structuredContent
    .result;
  assert.equal(fresh.markdown, save.markdown);
  const saved = await mcp("device_write", {
    ...save,
    expected: fresh.node.version,
    markdown: "Saved over MCP",
  });
  assert.equal(saved.structuredContent.result.version, 3);
  assert.equal((await client.write("session", save, signal)).kind, "conflict");
  assert.equal(
    (await client.read("session", { op: "read", id }, signal)).markdown,
    "Saved over MCP",
  );
  const parent = list.entries[1].id;
  const created = await client.write(
    "session",
    { op: "create", kind: "note", parent, name: "Draft.md", markdown: "text" },
    signal,
  );
  assert.equal(created.kind, "written");
  const moved = await mcp("device_write", {
    op: "move",
    id: created.entry.id,
    expected: created.entry.version,
    parent,
    name: "Ready.md",
  });
  assert.equal(moved.structuredContent.result.name, "Ready.md");
  assert.equal(
    (
      await client.write(
        "session",
        {
          op: "delete",
          id: created.entry.id,
          expected: moved.structuredContent.result.version,
        },
        signal,
      )
    ).kind,
    "written",
  );
  assert.deepEqual(
    (await client.read("session", { op: "list", parent }, signal)).entries,
    [],
  );
  const stranger = await world.request("list", {
    grant: { actorUserId: "other" },
  });
  assert.deepEqual((await stranger.json()).shares, []);
  world.people.delete("reader");
  assert.equal(
    (await client.read("session", { op: "read", id }, signal)).kind,
    "denied",
  );
  assert.equal(
    (await mcp("device_write", { ...save, expected: 3 })).isError,
    true,
  );
  clearTimeout(timer);
  ws.close(4403);
  server.close();
});

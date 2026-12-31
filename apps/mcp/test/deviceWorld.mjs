// Gateway + device relay in memory. Only identity lookups and socket transport are fakes.
import { handleDeviceWorkspace } from "../src/http/deviceWorkspace.js";
import { deviceRelay } from "../src/workspaceStore/deviceRelay.js";

export function deviceWorld(deps = {}) {
  const people = new Map(["owner", "reader", "other"].map((userId) => [
    userId, { userId, role: userId === "owner" ? "owner" : userId === "reader" ? "editor" : "member", personalWorkspaceId: "ws_" + userId, at: 1 },
  ]));
  const sockets = [];
  const calls = [];
  const config = { home: "object", live: true, time: Date.now() };
  const state = {
    acceptWebSocket: (ws, tags) => sockets.push(Object.assign(ws, { tags })),
    getWebSockets: (tag) => sockets.filter((ws) => ws.tags.includes(tag)),
  };
  const store = {
    rows: { workspaceId: () => "ws_team", home: () => config.contentHome ?? "bucket", list: () => ({ rows: config.content ?? [] }) },
    members: {
      home: () => config.home, getMeta: () => ({ kind: "shared", slug: "team" }),
      member: (id) => people.get(id) ?? null, list: () => ({ rows: Array.from(people.values()) }),
    },
    reach: (id) => ({ call: async () => ({ all: id === "ws_owner", live: config.live ? ["grant_mac"] : [] }) }),
  };
  const profilesFor = async () => new Map([...people.keys()].map((id) => [id, { handle: id }]));
  const relay = deviceRelay(state, store, profilesFor, {
    now: () => config.time, timeoutMs: 200,
    pair: () => [{}, {
      readyState: 1, sent: [], send(value) { this.sent.push(value); },
      serializeAttachment(value) { this.data = structuredClone(value); },
      deserializeAttachment() { return structuredClone(this.data); },
      close(code) { this.readyState = 3; this.code = code; },
    }],
    upgraded: () => new Response("opened"),
    ...deps,
  });
  const env = { WORKSPACE_STORE: {
    idFromName: (name) => name,
    get: (name) => ({ fetch: (req) => { calls.push({ name, req }); return relay.fetch(req); } }),
  } };
  const request = async (operation, { grant = {}, headers = {}, body = {}, slug = null } = {}) => {
    const host = ["audience", "socket"].includes(operation);
    const rpc = operation === "rpc";
    const controlPlane = { layoutWorkspace: deps.layoutWorkspace, resolveSession: async () => ({
      grantId: "grant_mac", clientId: host ? "mcp_desktop" : rpc ? "mcp_client" : "context_console",
      actorUserId: host ? "owner" : "reader", defaultWorkspaceId: "ws_team",
      scopes: host ? ["context:write", "context:private"] : ["context:read", "context:write"],
      workspaces: [{ workspaceId: "ws_team", slug: "team", role: host ? "owner" : "editor", kind: "shared", grantedNames: [] }],
      // Hosting is the desktop shell's own OAuth client, as the control plane
      // marks it in `/gateway/session`. A test overriding this to false (or
      // omitting it) stands in for any other client the owner approved.
      ...(host ? { clientDesktopShell: true } : {}),
      expiresAt: Date.now() + 3600000, ...grant,
    }) };
    const origin = "https://gateway.test";
    const path = rpc ? "/mcp/device" : "/device-workspace/" + operation;
    const req = new Request(origin + path, {
      method: host ? "GET" : "POST",
      headers: {
        Authorization: "Bearer cat_mac_" + "0".repeat(32),
        ...(operation === "socket" ? { Upgrade: "websocket", "x-device-owner-at": "1", "x-device-reader-at": "1", "x-device-id": "mac", "x-share-id": "share", "x-reader-id": "reader", "x-workspace-id": "ws_team" } : {}),
        ...headers,
      },
      body: host ? undefined : rpc ? JSON.stringify(body) : JSON.stringify({ workspaceId: "ws_team", shareId: "share", command: { op: "list" }, ...body }),
    });
    return await handleDeviceWorkspace(req, env, { path, slug, origin }, { controlPlane });
  };
  const mcp = async (name, args, grant = {}) => {
    const response = await request("rpc", { grant, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
    if (!response.ok) throw new Error("MCP transport " + response.status);
    return (await response.json()).result;
  };
  return { relay, request, mcp, config, people, sockets, calls };
}

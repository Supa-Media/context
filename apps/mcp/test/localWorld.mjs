// An owner's own Mac behind the real gateway, relay and tools. Fakes: who a token is, the socket, and the Mac's rows.
import { fakeMac } from "../../mobile/__tests__/support/fakeMac.ts";
import { attachContextOpener, onceEach } from "../src/http/contextOpener.js";
import { handleDeviceWorkspace } from "../src/http/deviceWorkspace.js";
import { resolveSession } from "../src/session.js";
import { callToolForSession } from "../src/tools/session.js";
import { deviceRelay } from "../src/workspaceStore/deviceRelay.js";

export const NAME = "Test Mac";
const ALL = ["context:read", "context:write", "context:private"];
const personal = (who) => ({ workspaceId: `ws_${who}`, slug: who, role: "owner", kind: "personal", grantedNames: [] });
const local = (role) => ({ workspaceId: "ws_local", slug: "studio", role, kind: "shared", hosting: "local", grantedNames: [] });

/** Everybody who matters: `owner` hosts it, `partner` owns it too, `member` and `editor` are in it, `stranger` is not. */
export const PEOPLE = {
  owner: [personal("owner"), local("owner"), { workspaceId: "ws_cloud", slug: "cloud", role: "owner", kind: "shared", grantedNames: [] }],
  partner: [personal("partner"), local("owner")],
  editor: [personal("editor"), local("editor")],
  member: [personal("member"), local("member")],
  stranger: [personal("stranger")],
};

export function localWorld() {
  const config = { time: Date.now(), live: new Set(["grant_mac"]), silent: false, onCommand: null };
  const mac = fakeMac();
  const objects = new Map();

  function objectNamed(name) {
    if (objects.has(name)) return objects.get(name);
    const sockets = [];
    const held = new Map();
    const relay = deviceRelay({
      acceptWebSocket: (ws, tags) => sockets.push(Object.assign(ws, { tags })),
      getWebSockets: (tag) => sockets.filter((ws) => ws.tags.includes(tag)),
      storage: { get: async (key) => held.get(key), put: async (key, value) => void held.set(key, structuredClone(value)) },
    }, {
      // A workspace hosted on a Mac has no rows and no members in its object.
      rows: { workspaceId: () => null, home: () => "bucket", list: () => ({ rows: [] }) },
      members: { home: () => "convex", getMeta: () => null, member: () => null, list: () => ({ rows: [] }) },
      reach: (id) => ({ call: async (_op, { grantIds }) => ({ all: true, live: id === "ws_owner" || id === "ws_partner" ? grantIds.filter((grant) => config.live.has(grant)) : [] }) }),
    }, async () => new Map(), {
      now: () => config.time, timeoutMs: 60,
      pair: () => {
        const ws = {
          readyState: 1, sent: [],
          send(value) {
            this.sent.push(value);
            const asked = JSON.parse(value === "device:pong" ? "null" : value);
            if (asked?.type === "own") setTimeout(() => answer(ws, asked), 0);
          },
          serializeAttachment(value) { this.data = structuredClone(value); },
          deserializeAttachment() { return structuredClone(this.data); },
          close(code) { this.readyState = 3; this.code = code; },
        };
        return [{}, ws];
      },
      upgraded: () => new Response("opened"),
    });
    async function answer(ws, { id, command }) {
      if (config.silent) return;
      const reply = await mac.localNotes("ws_local", command);
      if (config.onCommand?.(command, ws, relay) === "gone") return;
      relay.message(ws, JSON.stringify({ type: "result", id, status: reply.ok ? 200 : reply.status, ...(reply.ok ? { data: { result: reply.value } } : {}) }));
    }
    objects.set(name, { relay, sockets, held });
    return objects.get(name);
  }

  const env = { WORKSPACE_STORE: { idFromName: (name) => name, get: (name) => ({ fetch: (req) => objectNamed(name).relay.fetch(req) }) } };
  const controlPlane = (who, grant) => ({ resolveSession: async () => ({
    grantId: "grant_app", clientId: "context_console", actorUserId: who, defaultWorkspaceId: `ws_${who}`,
    scopes: ALL, workspaces: PEOPLE[who], expiresAt: Date.now() + 3_600_000, ...grant,
  }) });

  async function request(path, who, { grant = {}, headers = {}, body } = {}) {
    const origin = "https://gateway.test";
    const req = new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: "Bearer cat_app_" + "0".repeat(32), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return await handleDeviceWorkspace(req, env, { path, slug: null, origin }, { controlPlane: controlPlane(who, grant) });
  }

  return {
    config, mac, env, objectNamed,
    sockets: () => objectNamed("workspace:ws_local").sockets,
    /** The Mac app dials for its owner. */
    connect: (who = "owner", { grant = {}, headers = {} } = {}) => request("/device-workspace/socket", who, {
      grant: { grantId: "grant_mac", clientId: "mcp_desktop", clientDesktopShell: true, ...grant },
      headers: { Upgrade: "websocket", "x-device-access": "own", "x-workspace-id": "ws_local", "x-device-id": "mac", "x-share-id": "own", "x-device-name": encodeURIComponent(NAME), ...headers },
    }),
    /** The app on another device asks. */
    app: (command, who = "owner", { grant = {}, workspaceId = "ws_local" } = {}) => request("/device-workspace/own", who, { grant, body: { workspaceId, command } }),
    /** A connected AI app calls a tool. */
    async tool(name, args, who = "owner", { grant = {}, options = {} } = {}) {
      const session = await resolveSession("cat_app_" + "0".repeat(32), null, controlPlane(who, { clientId: "mcp_client", ...grant }), "header");
      const store = {};
      attachContextOpener(store, session, { env, controlPlane: {}, origin: "https://gateway.test", openOnce: onceEach(async () => { throw new Error("no store is opened for a workspace on a Mac"); }), pinnedName: "@context-lc" });
      const result = await callToolForSession({ name, arguments: { context: "@studio", ...args } }, store, session, options);
      return { error: result.isError === true, text: result.content.map((part) => part.text).join("\n") };
    },
  };
}

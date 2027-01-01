// A Mac that keeps a workspace, behind the real gateway, relay and tools. Fakes: who a token is, the socket, and the Mac's rows.
import { macHeadKind } from "../../../packages/shared/src/treeFrames.cjs";
import { fakeMac } from "../../mobile/__tests__/support/fakeMac.ts";
import { attachContextOpener, onceEach } from "../src/http/contextOpener.js";
import { handleDeviceWorkspace } from "../src/http/deviceWorkspace.js";
import { resolveSession } from "../src/session.js";
import { callToolForSession } from "../src/tools/session.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { ownIdentity } from "../src/http/ownMac.js";
import { deviceRelay } from "../src/workspaceStore/deviceRelay.js";
import { TREE_READER_HEADER } from "../src/workspaceStore/treeSockets.js";

export const NAME = "Test computer";
export const COPY = "a393b270-2015-41b4-86a8-28d8ced6ca54";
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

/** `openCloud`: opens the store of a workspace in the cloud, for what goes between one and the Mac. `given`: a real workspace object's store and storage, for one that moved to a Mac, under its own id. */
export function localWorld({ store: given = null, sql = durableSqlite().sql, workspaceId: home = "ws_local", openCloud = null } = {}) {
  /** What the control plane says of each person now: a test changes it as an owner would. */
  const people = structuredClone(PEOPLE);
  for (const rows of Object.values(people)) for (const row of rows) if (row.workspaceId === "ws_local") row.workspaceId = home;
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
      storage: { sql, get: async (key) => held.get(key), put: async (key, value) => void held.set(key, structuredClone(value)) },
    }, Object.assign(Object.create(given), given === null ? {
      // A workspace hosted on a Mac has no rows and no members in its object.
      rows: { workspaceId: () => null, home: () => "bucket", list: () => ({ rows: [] }) },
      members: { home: () => "convex", getMeta: () => null, member: () => null, list: () => ({ rows: [] }) },
    } : {}, {
      reach: (id) => ({ call: async (_op, { grantIds }) => ({ all: true, live: id === "ws_owner" || id === "ws_partner" ? grantIds.filter((grant) => config.live.has(grant)) : [] }) }),
    }), {
      now: () => config.time, timeoutMs: 500, // long enough for a busy machine; only what never answers waits it out
      pair: () => {
        const ws = {
          readyState: 1, sent: [],
          send(value) {
            this.sent.push(value);
            const asked = JSON.parse(value === "device:pong" ? "null" : value);
            if (asked !== null && asked.t === undefined && asked.type !== "ready") setTimeout(() => answer(ws, asked), 0);
          },
          serializeAttachment(value) { this.data = structuredClone(value); },
          deserializeAttachment() { return structuredClone(this.data); },
          close(code) { this.readyState = 3; this.code = code; },
        };
        return [{}, ws];
      },
      upgraded: () => new Response("opened"),
    });
    async function answer(ws, { type, id, command, rules }) {
      if (config.silent) return;
      if (type === "person") config.rules = rules;
      const reply = type === "own" ? await mac.localNotes(home, command) : type === "share" ? mac.share(command) : mac.localNotesFor(rules, command);
      if (await config.onCommand?.(command, ws, relay) === "gone") return;
      relay.message(ws, JSON.stringify({ type: "result", id, status: reply.ok ? 200 : reply.status, ...(reply.ok ? { data: { result: reply.value } } : {}) }));
    }
    objects.set(name, { relay, sockets, held, kept: () => relay.people.kept().length });
    return objects.get(name);
  }

  const env = { WORKSPACE_STORE: { idFromName: (name) => name, get: (name) => ({ fetch: (req) => objectNamed(name).relay.fetch(req) }) } };
  const controlPlane = (who, grant) => ({ resolveSession: async () => ({
    grantId: "grant_app", clientId: "context_console", actorUserId: who, defaultWorkspaceId: `ws_${who}`,
    scopes: ALL, workspaces: people[who], expiresAt: Date.now() + 3_600_000, ...grant,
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
    config, mac, env, objectNamed, people,
    sockets: () => objectNamed(`workspace:${home}`).sockets,
    /** The Mac app dials for its owner. */
    connect: (who = "owner", { grant = {}, headers = {} } = {}) => request("/device-workspace/socket", who, {
      grant: { grantId: "grant_mac", clientId: "mcp_desktop", clientDesktopShell: true, ...grant },
      headers: { Upgrade: "websocket", "x-device-access": "own", "x-workspace-id": home, "x-device-id": "mac", "x-share-id": "own", "x-device-name": encodeURIComponent(NAME), "x-device-server": COPY, ...headers },
    }),
    /** The app on another device asks. */
    app: (command, who = "owner", { grant = {}, workspaceId = home } = {}) => request("/device-workspace/own", who, { grant, body: { workspaceId, command } }),
    /** The session a person's app holds in this workspace, as every other route resolves it. */
    session: (who = "owner", { grant = {}, slug = "studio" } = {}) => resolveSession("cat_app_" + "0".repeat(32), slug, controlPlane(who, grant), "header"),
    /** The app's live socket, as `live/treeRoute.js` hands it on; null when the object leaves it to the ordinary tree. */
    async watch(who = "owner", { grant = {}, deadline = config.time + 300_000 } = {}) {
      const session = await resolveSession("cat_app_" + "0".repeat(32), null, controlPlane(who, grant), "header");
      const { relay, sockets } = objectNamed(`workspace:${home}`);
      const reader = { userId: who, scope: "private", groups: [], deadline, ...(ownIdentity(session, home) === null ? {} : { ownMac: true }) };
      const asked = new Request("https://object/tree", { headers: { [TREE_READER_HEADER]: JSON.stringify(reader) } });
      if (!relay.live.wants(asked)) return null;
      relay.live.accept(asked);
      const ws = sockets.at(-1);
      relay.live.message(ws, JSON.stringify({ t: "watch", folders: [], head: true }));
      return Object.assign(ws, { heard: () => ws.sent.splice(0).map((raw) => macHeadKind(JSON.parse(raw).token)) });
    },
    /** A connected AI app calls a tool. */
    async tool(name, args, who = "owner", { grant = {}, options = {} } = {}) {
      const session = await resolveSession("cat_app_" + "0".repeat(32), null, controlPlane(who, { clientId: "mcp_client", ...grant }), "header");
      const store = {};
      attachContextOpener(store, session, { env, controlPlane: {}, origin: "https://gateway.test", openOnce: onceEach(openCloud ?? (async () => { throw new Error("no store is opened for a workspace on a computer"); })), pinnedName: "@context-lc" });
      const result = await callToolForSession({ name, arguments: { context: "@studio", ...args } }, store, session, options);
      return { error: result.isError === true, text: result.content.map((part) => part.text).join("\n") };
    },
  };
}

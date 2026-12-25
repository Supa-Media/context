/**
 * Two workspaces with bots, for the tests of a bot's own store and of the doors to a Tex key (`botStore.test.mjs`,
 * `texKeyDoors.test.mjs`): real pieces over `node:sqlite`, and fake values throughout.
 */

import "./gatewayConnected.mjs";

import worker from "../src/index.js";
import { BotStore } from "../src/botStore.js";
import { actorFor } from "../src/context/identity.js";
import { sha256Hex } from "../src/controlPlane/index.js";
import { SCOPE_READ, SCOPE_WRITE } from "../src/session.js";
import { withTexRouting } from "../src/store/texRouting.js";
import { gatewayTexStore, serveTexStore } from "../src/texStore/wire.js";
import { texObjects } from "../src/texStore/objects.js";
import { callTexAction } from "../src/tools/session.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { durableSql } from "./texStoreFixture.mjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { savepoints } from "./durableSqlite.mjs";

export const SECRET = "gateway-secret-for-tests-only-0123456789";
export const noteId = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
/** The bots' ids: the note ids of their cards. */
export const [LEDGER_BOT, HIDDEN_BOT, LIN_BOT] = [noteId(1), noteId(2), noteId(3)];

/** The `BOT_STORE` namespace: real `BotStore` objects by name; `down` holds names that throw. */
export function botNamespace() {
  const objects = new Map();
  const down = new Set();
  const asked = [];
  return {
    objects,
    down,
    asked,
    idFromName: (name) => ({ name, toString: () => name }),
    get: (id) => ({
      fetch: async (request) => {
        asked.push(id.name);
        if (down.has(id.name)) throw new Error("object unavailable");
        if (!objects.has(id.name)) {
          const sql = durableSql();
          objects.set(id.name, new BotStore({ id: { name: id.name }, storage: { sql, transactionSync: savepoints(sql) } }, {}));
        }
        return await objects.get(id.name).fetch(request);
      },
    }),
  };
}

/** Workspace objects by name; each knows its bots' cards from `cards`, as its directory reads them from the notes. */
export function workspaceNamespace() {
  const objects = new Map();
  const texAsked = [];
  return {
    objects,
    texAsked,
    idFromName: (name) => ({ name, toString: () => name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const bodies = texObjects(sql);
        const held = { cards: [] };
        const store = {
          sql, objects: bodies, facts: workspaceFacts(sql, bodies), rows: workspaceRows(sql), person: personRows(sql), members: workspaceMembers(sql),
          binding: bindingRows(sql), marks: workspaceMarks(sql), mirror: mirrorOutbox(sql), transact: (fn) => fn(), flushMirror: async () => ({ done: true }), mirrorSoon: async () => {},
          areaRoutines: { bots: { cards: () => held.cards } },
        };
        // The person's Tex kept in the same object: its calls name their owner, and are listed in `texAsked`.
        const tex = texObjects(durableSql());
        const fetch = (request) => {
          const owner = request.headers.get("x-tex-owner");
          if (!owner) return serveWorkspaceStore(store, request);
          texAsked.push(`${owner} ${new URL(request.url).pathname.slice(1)}`);
          return serveTexStore(tex, request);
        };
        objects.set(id.name, { held, store, tex, fetch });
      }
      return objects.get(id.name);
    },
  };
}

export const CARDS = [
  { path: "bots/ada/ledger/about.md", slug: "ledger", ownerFolder: "ada", props: {}, id: LEDGER_BOT },
  { path: "bots/ada/hidden/about.md", slug: "hidden", ownerFolder: "ada", props: {}, id: HIDDEN_BOT },
  { path: "bots/lin/helper/about.md", slug: "helper", ownerFolder: "lin", props: {}, id: LIN_BOT },
];
export const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [{ path: "bots/ada/hidden/about.md", visibility: "private" }] };
export const answerFor = (workspaceId) => ({
  binding: { workspaceId, provider: "r2", endpoint: "https://s3.example-folders.test", bucket: `bucket-${workspaceId}`, accessKeyId: `key-${workspaceId}`, secretAccessKey: `secret-${workspaceId}`, capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome: "object", notesBackfilledAt: 1, status: "active" },
  searchIndex: null, meaningIndex: null, encryptionKey: null, rotation: null, noteCap: null, managedEncryption: null, privacy: RULES, idLayout: "keys", features: {}, keyed: true,
});

/** Ada owns the shared workspace `wsTeam` and Lin is a member of it; Mallory owns `wsOther`, whose bot is called `ledger` too. */
export async function world() {
  const spaces = workspaceNamespace();
  const bots = botNamespace();
  const env = { WORKSPACE_STORE: spaces, BOT_STORE: bots, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const workspace = async (id, cards, members) => {
    const client = workspaceClient(env, id);
    await client.setHome("object");
    await client.setEncryption("none");
    const { store, held } = spaces.get({ name: `workspace:${id}` });
    store.rows.pinWorkspace(id);
    held.cards = cards;
    store.rows.put([{ id: `d-${id}`, path: "bots", kind: "folder", at: 1 }, ...cards.map((card) => ({ id: `f-${card.id}`, path: card.path, kind: "file", at: 2, storageKey: `notes/${card.id}.md`, noteId: card.id, etag: "e" }))]);
    store.rows.putRules(RULES);
    store.members.put("members", members.map(([user, role]) => ({ userId: `u-${user}`, personalWorkspaceId: `p-${user}`, role, groups: [], at: 1 })));
    store.members.setHome("object");
    store.rows.markBackfilled(1);
    store.binding.put({ sealed: await sealBinding(answerFor(id), { secret: SECRET, workspaceId: id }), at: Date.now(), epoch: store.binding.get().epoch });
    return { client, store, held };
  };
  const team = await workspace("wsTeam", [...CARDS], [["ada", "owner"], ["lin", "editor"]]);
  const other = await workspace("wsOther", [{ ...CARDS[0], path: "bots/mallory/ledger/about.md", ownerFolder: "mallory", id: noteId(9) }], [["mallory", "owner"]]);
  /** A console grant for `who` in `ws`; `full` is an owner's full-access connection. */
  const token = async (who, ws, role, { full = true, letter = "a", clientId = "context-console", home = ws } = {}) => {
    const personal = `p-${who}`;
    const access = workspaceClient(env, personal).access;
    const bearer = objectToken("access", personal, letter.repeat(43));
    await access.pin(`u-${who}`);
    await access.reach.put([{ workspaceId: personal, slug: who, kind: "personal", role: "owner", groups: [], at: 1 }, { workspaceId: ws, slug: ws.toLowerCase(), kind: "shared", role, groups: [], at: 1 }]);
    await access.connections.put([{ clientId, clientName: "Context", workspaceId: home, status: "active", at: 1, grantId: `g-${who}-${letter}`, scopes: [SCOPE_READ, SCOPE_WRITE, ...(full ? ["context:private"] : [])], tokenHash: await sha256Hex(bearer), refreshHash: await sha256Hex(`${bearer}r`), expiresAt: Date.now() + 3_600_000 }]);
    await access.setHome(ACCESS_HOMES.OBJECT);
    return bearer;
  };
  return { env, spaces, bots, team, other, token, workspace };
}

/** One bot's run, as Tex's Worker reaches the door with that run's grant. */
export function run(w, { ws = "wsTeam", who = "ada", bot = "ledger", role = "owner", flags = ["bots.on-tex"], kind = "shared", client = `context_bot_runner_${bot}`, env = w.env } = {}) {
  const session = { workspaceId: ws, workspaceKind: kind, role, scope: "team", scopes: [SCOPE_READ, SCOPE_WRITE], actorUserId: `u-${who}`, actorClientId: client, grantedGroups: [], flags, workspaces: [{ workspaceId: `p-${who}`, slug: who, kind: "personal", role: "owner" }] };
  const store = withTexRouting(createMemoryStore(), { workspaceId: ws, texStore: gatewayTexStore(env) });
  Object.defineProperty(store, "objectReading", { value: { client: workspaceClient(w.env, ws), home: "object", scope: "team", names: [], workspaceId: ws, userId: `u-${who}`, workspaceKind: kind } });
  store.actor = actorFor(session);
  const call = async (args) => await callTexAction({ name: "tex_ledger", arguments: args }, store, session);
  return Object.assign(call, { value: async (args) => (await call(args)).structuredContent?.value });
}

export const said = (id, words) => ({ v: 1, id, at: 1_000, kind: "text", event: "text", from: { kind: "person" }, text: words });
export const NONE = { methods: null, keeps: false };

/** The workspace's bucket, which backup copies are written behind to, in memory; answers how to put the real `fetch` back. */
export function memoryBucket() {
  const real = globalThis.fetch;
  const kept = new Map();
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname !== "s3.example-folders.test") return new Response("{}", { status: 503 });
    const headers = { etag: '"e"' };
    if (request.method === "PUT") return kept.set(url.pathname, new Uint8Array(await request.arrayBuffer())), new Response(null, { headers });
    if (request.method === "DELETE") return kept.delete(url.pathname), new Response(null, { status: 204 });
    if (url.searchParams.get("list-type") === "2") return new Response("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>");
    return kept.has(url.pathname) ? new Response(request.method === "HEAD" ? null : kept.get(url.pathname), { headers }) : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
  };
  return () => { globalThis.fetch = real; };
}

export async function download(w, token, body, ws = "wsteam") {
  const response = await worker.fetch(new Request(`https://mcp.context.test/@${ws}/files/bot-stores`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), w.env, createWorkerCtx().ctx);
  return { status: response.status, body: await response.json() };
}


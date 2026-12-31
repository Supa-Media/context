/**
 * A workspace object with one bot on Tex's system in it, and the gateway beside it with a stand-in for Tex and for the
 * control plane's grants, for `texBots.test.mjs` and `texBatch.test.mjs`. Fake values throughout.
 */
import { createHash } from "node:crypto";
import botRun from "../../../packages/shared/src/texContract/botRun.cjs";
import { helperAction, serveBotLost, serveBotWake, serveTexBotMessage } from "../src/botRunner/texBots.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { TEX_GIVEN_OP } from "../src/workspaceStore/texGiven.js";
import { TEX_HELPER_OP } from "../src/workspaceStore/texHelpers.js";
import { TEX_LIMIT_OP } from "../src/workspaceStore/texLimits.js";
import { durableSqlite } from "./durableSqlite.mjs";

const { BOT_LOST_PATH, BOT_WAKE_PATH } = botRun;
export const WS = "ws_crew";
export const OTHER = "ws_other";
export const PATH = "bots/nora/ledger/about.md";
export const hashOf = (token) => createHash("sha256").update(token).digest("hex");
export const cardText = (lines = {}) => `---\n${Object.entries({ kind: "agent", holder: "Ledger", bot: "claude", mail_name: "ledger", belongs_to: '"@nora"', system: "tex", harness: "pi", ...lines }).filter(([, value]) => value !== null).map(([key, value]) => `${key}: ${value}`).join("\n")}\n---\n`;

/** The real workspace object, with one bot's card in it. */
export async function objectOf(workspaceId, { lines = {}, exports, env = {}, now = null, sockets = [], apps, sheetCatalog } = {}) {
  const { sql, transact } = durableSqlite();
  const waits = [];
  const object = new WorkspaceStore(
    {
      id: { toString: () => `object-${workspaceId}` },
      storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
      waitUntil: (promise) => waits.push(promise),
      getWebSockets: (tag) => sockets.filter((ws) => ws.tag === tag),
      acceptWebSocket() {},
      setWebSocketAutoResponse() {},
      exports,
    },
    { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret", ...env },
  );
  if (apps !== undefined) object.objectApps = apps;
  if (sheetCatalog !== undefined) object.sheetCatalog = sheetCatalog;
  const store = object.ready();
  store.rows.pinWorkspace(workspaceId);
  store.rows.put(["areas", "bots", "bots/nora", "bots/nora/ledger", "bots/nora/ledger/mail"].map((path, index) => ({ id: `f-${index}`, path, kind: "folder", at: 1 })));
  const put = async (n, path, text, at = 2) => {
    const noteId = `0199a000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
    const { etag } = await store.objects.put(`notes/${noteId}.md`, text);
    store.rows.put([{ id: `row-${n}`, noteId, path, kind: "file", storageKey: `notes/${noteId}.md`, etag, at }]);
    store.areaRoutines.bots.forget();
    return noteId;
  };
  const botId = await put(1, PATH, cardText(lines));
  store.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [] }, "member");
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  if (now !== null) store.texHelpers = (await import("../src/workspaceStore/texHelpers.js")).texHelpers(store, { now });
  const call = async (op, fields) =>
    await (await object.fetch(new Request(`https://store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId, ...fields }) }))).json();
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.allSettled(waits.splice(0));
    }
  };
  return { object, store, call, put, settle, botId };
}

/** The gateway's side: grants, sessions, the bot's card as its person reads it, and Tex. */
export function gateway({ card = {}, flags = [], status = undefined, bound = { ok: true }, tex = async () => ({ taken: true, keeps: true }), wired = async () => ({ on: true }), users = { nora: "u_nora" } } = {}) {
  const live = new Map();
  const kept = new Map();
  const seen = { kept, asked: [], told: [], bound: [], ended: [], wired: [], statuses: [] };
  let made = 0;
  const current = { path: PATH, props: { system: "tex", harness: "pi" }, name: "Ledger", owner: "@nora", mine: true, ...card };
  const objects = new Map();
  const deps = {
    controlPlane: {
      botRunGrant: async (workspaceId, ask) => {
        seen.asked.push({ workspaceId, ...ask });
        const userId = users[ask.owner.replace("@", "")];
        if (userId === undefined) return { grant: null };
        const accessToken = `cat_${String(++made).padStart(64, "0")}`;
        live.set(hashOf(accessToken), { workspaceId, userId, bot: ask.bot, accessToken });
        return { grant: { accessToken, grantId: `g${made}`, expiresAt: 1000 + made, workspaceId } };
      },
      botRunEnd: async (_workspaceId, { grants }) => {
        seen.ended.push(grants);
        for (const hash of grants ?? [...live.keys()]) live.delete(hash);
        return { status: "ended" };
      },
    },
    resolve: async (token) => {
      const held = live.get(hashOf(token));
      if (held === undefined) throw new Error("no session");
      return { workspaceId: held.workspaceId, actorUserId: held.userId, actorClientId: `context_bot_runner_${held.bot}`, grantId: "g", scopes: ["context:read", "context:write"], flags, accessToken: token };
    },
    openStore: async () => ({}),
    attach: () => {},
    findCard: async () => current,
    bind: async (_store, what) => (seen.bound.push(what), bound),
    wait: async () => {},
    openWorkspace: (_env, id) => (objects.has(id)
      ? { texHelper: (fields) => objects.get(id).call(TEX_HELPER_OP, fields), texGiven: (fields) => objects.get(id).call(TEX_GIVEN_OP, fields), texLimit: (fields) => objects.get(id).call(TEX_LIMIT_OP, fields) }
      : { texLimit: async () => ({ ok: true, over: false }), texHelper: async () => ({ found: false }), texGiven: async ({ act, run, ...rest }) => (act === "given" ? kept.set(run, rest) : act === "dropped" ? kept.delete(run) : null, { ok: true }) }),
    timeoutMs: 50,
  };
  const env = { CONTEXT_BOT_RUNNER: "on", TEXTING: { botRun: async (call) => (seen.told.push(call), await tex(call)), runWired: async (ask) => (seen.wired.push(ask), await wired(ask)), ...(status === undefined ? {} : { botStatus: async (ask) => (seen.statuses.push(ask), await status(ask)) }) } };
  const message = async (body = {}) => {
    const response = await serveTexBotMessage(new Request("https://tex-bots/message", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", botName: "Ledger", message: { type: "mail", urgent: true, from: "@nora", text: "hello" }, ...body }) }), env, deps);
    return { status: response.status, ...(await response.json()) };
  };
  const wake = async (body) => {
    const response = await serveBotWake(new Request(`https://tex-mcp${BOT_WAKE_PATH}`, { method: "POST", body: JSON.stringify(body) }), env, deps);
    return { status: response.status, ...(await response.json()) };
  };
  const lost = async (body) => {
    const response = await serveBotLost(new Request(`https://tex-mcp${BOT_LOST_PATH}`, { method: "POST", body: JSON.stringify(body) }), env, deps);
    return response.status;
  };
  /** A live run of the bot, and its door calls. */
  const run = async (workspaceId = WS, bot = "ledger", owner = "@nora") => {
    const { grant } = await deps.controlPlane.botRunGrant(workspaceId, { owner, bot });
    const session = await deps.resolve(grant.accessToken);
    return { token: grant.accessToken, hash: hashOf(grant.accessToken), session, says: (args, as = session) => helperAction(args, as, { env, token: grant.accessToken }, deps) };
  };
  return { live, seen, deps, env, current, objects, message, wake, lost, run };
}

export const quiet = (t) => t.mock.method(console, "log", () => undefined);

/**
 * Agent Mail's page actions against the real thing (SUPA-292): the gateway's own session, store and mail tool over real
 * workspace objects (`src/workspaceStore.js`), one in-memory SQLite each, with the mail rows on. Invented people, bots
 * and mail only.
 *
 * The workspace `team` has three positions: pos-1 is held by Nora (a person, its owner), pos-2 by the bot Atlas and
 * pos-3 by the bot Birch. Kim is an editor who holds no position, and Lee a member who may only read.
 */

import { WorkspaceStore } from "../src/workspaceStore.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { createControlPlane, sha256Hex } from "../src/controlPlane/index.js";
import { resolvePresentedSession } from "../src/http/presentedToken.js";
import { decorateRequestStore } from "../src/http/requestStore.js";
import { storeForSession } from "../src/sessionStore.js";
import { closeAsks } from "../src/asks/closeAsks.js";
import { handleMailAct } from "../src/live/mailActRoute.js";
import mail from "../../../packages/shared/src/mail.cjs";
import comments from "../../../packages/shared/src/comments.cjs";
import { durableSqlite } from "./durableSqlite.mjs";
import { MAIL_ROWS_ON } from "./mailRowsWorld.mjs";
import worker from "../src/index.js";
import { createWorkerCtx } from "./workerCtx.mjs";

const SECRET = "gateway-secret-for-tests-only-0123456789";
const TEAM = "wTeam";
const RULES = { etag: "m.1", accessVersion: 1, folders: ["bots", "inbox", "organization", "areas", "archive"].map((prefix) => ({ prefix, visibility: "team" })), notes: ["inbox/mail/direct/bot-atlas--bot-hush.md", "organization/positions/founder/ask-rules/hush.md"].map((path) => ({ path, visibility: "private" })) };

const card = (holder, bot) => `---\nholder: ${holder}\nkind: agent\nbot: ${bot}\nbelongs_to: "@nora"\nreach: webhook\n---\n\n# ${holder}\n`;
const seat = (pos, kind, actor, title) => `---\nkind: ${kind}\npos: ${pos}\nactor: ${actor}\ntitle: ${title}\n---\n\n# ${title}\n`;

/** A mail note's text from its lines, each `{ at, from, to, text, replyTo?, mailKind? }`. */
export function mailNote(title, lines = []) {
  let text = `# ${title}\n`;
  for (const line of lines) text = comments.applyChanges(text, mail.appendMail(text, { kind: "mail", ...line }).changes);
  return text;
}

function namespace(env) {
  const objects = new Map();
  return {
    idFromName: (name) => ({ name, toString: () => name }),
    get(id) {
      if (!objects.has(id.name)) {
        const { sql, transact } = durableSqlite();
        const state = {
          id: { name: id.name, toString: () => id.name },
          storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} },
          waitUntil: () => {},
          getWebSockets: () => [],
          acceptWebSocket() {},
          setWebSocketAutoResponse() {},
        };
        objects.set(id.name, new WorkspaceStore(state, env));
      }
      return objects.get(id.name);
    },
  };
}

const PEOPLE = { nora: "owner", kim: "editor", lee: "member" };

/** Everything outside the objects: a control plane that knows no path the object does not, and a backup bucket that is away. */
globalThis.fetch = async (input) => {
  const url = String(input?.url ?? input);
  return url.endsWith("/gateway/note-ids/lookup") ? Response.json({ keyed: true, notes: {}, texHomes: {} }) : Response.json({ error: "not_found" }, { status: 404 });
};

export async function actWorld({ founderHandle = "", builderParent = "", links = [], on = true, settings = {}, capabilities = { conditionalWrite: true } } = {}) {
  const env = { GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40), CONTEXT_ORG_CORE: "on", CONTEXT_AUTHORITY_PREVIEW_WORKSPACE: "*", ...(on ? MAIL_ROWS_ON : {}), ...settings };
  const ns = namespace(env);
  env.WORKSPACE_STORE = ns;
  /** One workspace whose notes, members and storage are its own object's. */
  const openWorkspace = async (workspaceId, slug, kind) => {
    const held = ns.get(ns.idFromName(`workspace:${workspaceId}`)).ready();
    const client = workspaceClient(env, workspaceId);
    await client.setHome("object");
    await client.setEncryption("none");
    await client.rules.put(RULES, "member");
    held.rows.pinWorkspace(workspaceId);
    held.rows.markBackfilled(1);
    held.members.setMeta("workspace", { slug, kind });
    held.members.setHome("object");
    held.binding.put({
      sealed: await sealBinding(
        {
          binding: { workspaceId, provider: "r2", endpoint: "https://s3.example-mail-act.test", bucket: `bucket-${slug}`, accessKeyId: `key-${slug}`, secretAccessKey: `secret-${slug}`, capabilities, notesHome: "object", status: "active" },
          searchIndex: null, meaningIndex: null, encryptionKey: null, rotation: null, noteCap: null, managedEncryption: null, privacy: RULES, idLayout: "keys", features: {}, keyed: true,
        },
        { secret: SECRET, workspaceId },
      ),
      at: Date.now(),
      epoch: held.binding.get().epoch,
    });
    return held;
  };
  const team = await openWorkspace(TEAM, "team", "shared");
  const client = workspaceClient(env, TEAM);
  const tokens = {};
  for (const [name, role] of Object.entries(PEOPLE)) {
    const home = `p${name}`;
    const user = `u${name}`;
    team.members.put("members", [{ userId: user, personalWorkspaceId: home, role, groups: [], at: 1 }]);
    const access = workspaceClient(env, home).access;
    await access.pin(user);
    await access.reach.put([
      { workspaceId: home, slug: name, kind: "personal", role: "owner", groups: [], at: 1 },
      { workspaceId: TEAM, slug: "team", kind: "shared", role, groups: [], at: 1 },
    ]);
    const connect = async (key, clientId, scopes = []) => {
      tokens[key] = objectToken("access", home, key.padEnd(43, "a").replace(/[^A-Za-z0-9_-]/g, "0"));
      await access.connections.put([{ grantId: `g${key}`, clientId, clientName: "Context", workspaceId: TEAM, scopes: ["context:read", "context:write", ...scopes], tokenHash: await sha256Hex(tokens[key]), refreshHash: await sha256Hex(`${tokens[key]}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 }]);
    };
    // The app asks for the private tier, which only an owner is given (`apps/convex/functions/agentGrant.ts`).
    await connect(name, "context_console", ["context:private"]);
    await connect(`${name}Ai`, "some_ai_client", ["context:private"]);
    await access.setHome(ACCESS_HOMES.OBJECT);
  }

  let made = 0;
  const ids = new Map();
  const seen = new Set();
  /** A note put in place: its folders, its bytes and its row. */
  const put = async (path, text) => {
    const parts = path.split("/").slice(0, -1);
    parts.forEach((_, index) => {
      const folder = parts.slice(0, index + 1).join("/");
      if (!seen.has(folder)) team.rows.put([{ id: `d-${folder.replace(/[^a-z0-9]/g, "-")}`, path: folder, kind: "folder", at: 1 }]);
      seen.add(folder);
    });
    const noteId = `0199c000-0000-7000-8000-${String((made += 1)).padStart(12, "0")}`;
    const written = await team.objects.put(`notes/${noteId}.md`, text);
    team.rows.put([{ id: `r-${made}`, noteId, path, kind: "file", storageKey: `notes/${noteId}.md`, etag: written.etag, at: 2 }]);
    // As the object is told when a row lands, so the mail rows know the note's chat.
    team.mailRows?.treeChanged({ paths: [path] });
    ids.set(path, noteId);
    return noteId;
  };
  await put("bots/nora/atlas/about.md", card("Atlas", "atlas"));
  await put("bots/nora/birch/about.md", card("Birch", "birch"));
  // One conversation already there, so the folder is.
  await put("inbox/mail/direct/bot-atlas--bot-birch.md", mailNote("Mail between atlas and birch", [{ at: "2026-12-21T10:00:00.000Z", from: "atlas", to: "birch", text: "[topic: Deploy] Ship it?" }]));
  await put("organization/positions/founder/about.md", seat(1, "human", "unora", "Founder").replace("title:", founderHandle ? `holder: "${founderHandle}"\ntitle:` : "title:"));
  await put("organization/positions/builder/about.md", seat(2, "bot", "atlas", "Builder").replace("title:", builderParent ? "reports_to: " + builderParent + "\ntitle:" : "title:"));
  await put("organization/positions/reviewer/about.md", seat(3, "bot", "birch", "Reviewer"));

  workspaceDecisionLedger(team.sql).create("chart", { links });

  /** One call as the app makes it: the bearer's session, its store, then the route. `null` is "not an act". */
  const called = async (who, body, work, headers = {}) => {
    const request = new Request("https://gateway.test/@team/files/mail", { method: "POST", headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
    const controlPlane = createControlPlane(env);
    const session = await resolvePresentedSession(request, { pathToken: null, path: "/files/mail", slug: "team", controlPlane });
    const store = await storeForSession(session, env, controlPlane);
    const { ctx } = createWorkerCtx();
    decorateRequestStore(store, { session, env, controlPlane, ctx, request, origin: null });
    return await work(request, store, session);
  };
  const act = async (who, body, headers) => {
    const response = await called(who, body, handleMailAct, headers);
    return response === null ? null : { status: response.status, ...(await response.json()) };
  };
  /** The act itself, for `who`'s own app and past the route's own checks. */
  const closeDirect = async (who, fields, run = closeAsks) => await called(who, {}, async (_request, store, session) => await run(store, session, fields));
  /** `bot` closing asks from its own login, which is `who`'s AI app bound as that bot (`asks/closeAsks.js`). */
  const closeAs = async (who, bot, fields, run = closeAsks) => {
    await bind(who, bot);
    return await called(`${who}Ai`, {}, async (_request, store, session) => await run(store, session, { ...fields, acting: { bot, person: `u${who}`, ...fields.acting } }));
  };
  /** `who`'s AI app bound as `bot`, which is how one of its tool calls comes from that bot. */
  const bind = async (who, bot) => await client.mail.bind({ grantId: `g${who}Ai`, bot, name: bot, scope: "private", groups: [], audience: "member", userId: `u${who}` });
  /** The app's Agent Mail page asking for its list (or `body`: a row read, an act), through the gateway's own route, and everything left behind it. */
  const page = async (who, body = {}) => {
    const { ctx, settle } = createWorkerCtx();
    const request = new Request("https://gateway.test/@team/files/mail", { method: "POST", headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const response = await worker.fetch(request, env, ctx);
    const answer = { status: response.status, ...(await response.json()) };
    await settle();
    return answer;
  };
  /** One MCP tool call through the gateway's own door, as an AI client connected by `who` makes it, and its words. */
  const tool = async (who, name, args) => {
    const { ctx, settle } = createWorkerCtx();
    const request = new Request("https://gateway.test/mcp", { method: "POST", headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    const response = await worker.fetch(request, env, ctx);
    const answer = await response.json();
    await settle();
    return { isError: answer.result?.isError === true, text: answer.result?.content?.[0]?.text ?? JSON.stringify(answer) };
  };
  const idAt = (path) => team.rows.byPath(path)?.noteId ?? null;
  const textAt = (path) => {
    const row = team.rows.byPath(path);
    const held = row ? team.objects.get(`notes/${row.noteId}.md`) : null;
    return held?.body ? new TextDecoder().decode(held.body) : null;
  };
  const lines = (path) => mail.parseMail(textAt(path) ?? "").events.filter((event) => event.kind === "mail");
  return { env, team, tokens, openWorkspace, put, called, act, bind, closeAs, closeDirect, page, tool, idAt, textAt, lines };
}

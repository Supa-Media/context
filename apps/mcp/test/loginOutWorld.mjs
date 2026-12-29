/**
 * A bot's run on its person's kept computer with its environment's logins (`loginOut.test.mjs`, `loginRuns.test.mjs`): the
 * real gate, machine rows, sockets, vault and door, a runner that signs as the Rust one does, and a website that is a
 * stub. Every value is synthetic and no real account is reached.
 */
import assert from "node:assert/strict";

import { loginsAct } from "../src/botRunner/loginApproval.js";
import { removeNetworkSecret, saveNetworkSecret } from "../src/botRunner/networkSecrets.js";
import { saveEnvironmentClaude, saveEnvironmentCodex } from "../src/botRunner/environmentSignIns.js";
import { handleLoginOut } from "../src/http/loginOut.js";
import { etagHex } from "../src/texStore/sha256.js";
import { listMeta } from "../src/vault/entries.js";
import { commentPings } from "../src/workspaceStore/commentPings.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { createHash, randomBytes } from "node:crypto";
import { COMPUTER, ENV, NEW, TOKEN, world as machineSide, WS } from "./botOnMachineWorld.mjs";
import { durableSqlite } from "./durableSqlite.mjs";
import { protocol } from "./machineWorld.mjs";
import { logged, sessionOf, world as noteSide } from "./texBotWorld.mjs";

export { logged, removeNetworkSecret };
export const KEPT = { bots: "mine", dedicated: true };
export const CLAUDE = `sk-ant-oat01-nora-${"b".repeat(40)}`;
export const SITE = `site-key-${"d".repeat(30)}`;
export const ADES = `ades-key-${"e".repeat(30)}`;
export const PRIVATE = "a private question";
export const CARD = "bots/nora/ledger/about.md";
export const PROD = "bots/nora/environments/prod.md";
const users = { nora: "user_nora", ade: "user_ade" };
const cardText = (more = "") => `---\n${Object.entries({ ...COMPUTER, belongs_to: '"@nora"', environment: "prod" }).map(([key, value]) => `${key}: ${value}`).join("\n")}\n${more}---\nKeeps the books.\n`;
/** The id a note at `path` has here. */
export const noteIdOf = (path) => path.replace(/[^a-z0-9]/gi, "-");
const sha = (text) => createHash("sha256").update(text).digest("hex");
export const b64url = (value) => Buffer.from(value).toString("base64url");

/** A ChatGPT sign-in, of the shape the gateway reads its end from. */
export const chatgptOf = (label, days = 5) => ({ access_token: `e30.${b64url(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + days * 86400, label }))}.synthetic-${label}`, refresh_token: `rt-${label}-${"f".repeat(30)}`, account_id: `acct-${label}` });

/** `chatgpt`: Nora's ChatGPT sign-ins, and `runner` the bot runner's binding they leave through. `signIn`, `site`: whether Nora saved a Claude sign-in and a website's key. Ade always saved one of their own. `object`: what the workspace objects' own Worker is given, where that isn't what the gateway has (`more`). */
export async function loginWorld({ signIn = true, site = true, facts = {}, approved = true, settings = KEPT, chatgpt = [], runner = undefined, more = {}, object = null, repos = [], members: belong = Object.values(users) } = {}) {
  const members = new Set(belong);
  const env = runner === undefined ? { ...ENV, ...more } : { ...ENV, ...more, BOT_RUNNER: { fetch: async (url, init) => (new URL(url).hostname === "bot-runner" ? Response.json({ state: "idle" }) : await runner(url, init)) } };
  const notes = { [CARD]: cardText(), [PROD]: `---\nnetwork: allowlist\nhosts: [api.example.org]\n${repos.length > 0 ? `repos: [${repos.join(", ")}]\n` : ""}---\n\n## Setup\n\n\`\`\`sh\necho hello\n\`\`\`\n` };
  const m = machineSide({ members, env: object === null ? env : { ...ENV, ...object }, etagNow: (key) => { const path = Object.keys(notes).find((each) => key === `notes/${noteIdOf(each)}.md`); return path === undefined ? null : etagHex(new TextEncoder().encode(notes[path])); }, cards: { ledger: { path: CARD, slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, environment: "prod" } } } });
  const b = await noteSide();
  const session = (handle, client = "context_bot_runner_ledger", more = {}) => sessionOf({ workspaceId: WS, actorUserId: users[handle], actorClientId: client, ...more });
  const as = (handle) => b.as(session(handle), `@${handle}`);
  if (signIn) assert.equal((await saveEnvironmentClaude(as("nora"), "prod", CLAUDE)).ok, true);
  for (const auth of chatgpt) assert.equal((await saveEnvironmentCodex(as("nora"), "prod", auth)).ok, true);
  if (site) assert.equal((await saveNetworkSecret(as("nora"), { environment: "prod", host: "api.example.org", header: "x-site-key", scheme: "", value: SITE })).ok, true);
  assert.equal((await saveNetworkSecret(as("ade"), { environment: "prod", host: "api.ades.example", header: "Authorization", scheme: "Bearer", value: ADES })).ok, true);
  as("nora");
  m.gate.readNote = async (_store, _scope, path) => (notes[path] === undefined ? { isError: true, content: [{ type: "text", text: "Note not found" }] } : { opened: { text: notes[path], noteId: noteIdOf(path) }, content: [] });
  m.gate.listVault = () => listMeta(b.store, b.store.encryptionKey, WS);
  const pings = commentPings(durableSqlite().sql);
  for (const [handle, userId] of Object.entries(users)) assert.ok(pings.learn(`@${handle}`, userId), handle);
  const objects = { machines: m.machines, machineSockets: m.sockets, commentPings: pings };
  const callWorkspace = async (_env, _workspace, op, fields) => await (await serveMachineCall(objects, op, fields)).json();
  m.gate.callWorkspace = callWorkspace;
  const app = (ask, { person = true, mcpOwner = false, mcpPerson = false, handle = "nora", card = { path: CARD, owner: `@${handle}`, mine: true, name: "Ledger" } } = {}) => loginsAct({ bot: "ledger", ...ask }, as(handle), session(handle, "context_console"), env, card, {
    person, mcpOwner, mcpPerson,
    readNote: m.gate.readNote,
    list: m.gate.listVault,
    callWorkspace,
    computers: async (fields) => {
      const answer = await (await m.computers.serve(fields)).json();
      await m.settle();
      return answer;
    },
  });
  const machine = await m.add("mch_nora", "user_nora", settings);
  const server = await m.connect(machine, { ...NEW, loginForwarder: true, ...facts });
  const w = {
    ...m,
    members,
    notes,
    env,
    app,
    machine,
    server,
    callWorkspace,
    vault: as,
    /** The object's own answer to a request, with no door in front. */
    callWorkspaceOf: async (request) => {
      const header = (name) => request.headers.get(name);
      return await callWorkspace(null, WS, "ws.machine.logins", { act: "use", machineId: machine.id, runId: header("x-context-run"), method: request.method, address: Buffer.from(header("x-context-out-token"), "base64url").toString(), at: Number(header("x-context-at")), nonce: header("x-context-nonce"), signature: header("x-context-signature"), grantHash: sha(header("x-context-run-token")) });
    },
    /** The person approves the bot as it is now, in the app. */
    async approve() {
      const [status] = await app({ op: "logins-status" });
      return await app({ op: "logins-approve", version: status.version });
    },
    async start() {
      await m.deliver();
      return m.assigns(server).at(-1) ?? null;
    },
    /** One request as the runner makes it. `over` changes a field after or before it is signed. */
    async request(assign, { address = "https://api.anthropic.com/v1/messages?beta=true", method = "POST", body = method === "GET" ? undefined : JSON.stringify({ messages: [{ role: "user", content: PRIVATE }] }), headers = {}, at = m.clock.at, nonce = b64url(randomBytes(16)), keys = machine.keys, machineId = machine.id, runId = assign.runId, runGrant = assign.grant.token, signed = {}, over = {}, signal } = {}) {
      const signature = await keys.sign(protocol.machineOutSigningText({ machineId, runId, method, address, at, nonce, grantHash: sha(runGrant), ...signed }));
      const all = { Authorization: `Bearer cmg_${"1".repeat(64)}`, "x-context-run": runId, "x-context-run-token": runGrant, "x-context-out-token": b64url(address), "x-context-at": String(at), "x-context-nonce": nonce, "x-context-signature": signature, ...Object.fromEntries(Object.entries(headers).map(([name, value]) => [`x-out-${name}`, value])), ...over };
      return new Request("https://mcp.example.invalid/machines/out", { method, headers: all, body, signal });
    },
    /** That request through the door, against `site(url, init)`. Nothing private may be in the log, whatever happened. */
    async out(assign, options = {}, { site: answer = () => new Response("ok"), deps = {}, read = true } = {}) {
      const tries = [];
      const spent = [];
      const request = options instanceof Request ? options : await w.request(assign, options);
      let text = null;
      const { answer: response, lines } = await logged(async () => {
        const got = await handleLoginOut(request, env, {
          controlPlane: { texMachineResolve: async (grant) => (grant === `cmg_${"1".repeat(64)}` ? { machineId: "mch_nora", workspaceId: WS } : grant === `cmg_${"2".repeat(64)}` ? { machineId: "mch_other", workspaceId: WS } : null) },
          resolve: async (token) => session(token.slice(TOKEN.length).split(".")[0]),
          openStore: async (who) => b.as(who),
          fetcher: async (url, init) => {
            const headers = Object.fromEntries(new Headers(init.headers));
            tries.push({ url, method: init.method, headers, redirect: init.redirect, signal: init.signal, body: init.body == null ? null : await new Response(init.body).text() });
            return await answer(url, init, tries.length);
          },
          callWorkspace,
          spendOf: () => ({ over: async () => false, totalSpent: async () => false, add: async (...each) => void spent.push(each) }),
          now: () => m.clock.at,
          againAfterMs: [1, 1],
          ...deps,
        });
        if (read) text = await got.text().catch(() => "(cut)");
        return got;
      });
      const held = lines.join("\n");
      for (const never of ["backend-api", "acct-", "synthetic-", "ghs_", "acme", CLAUDE, SITE, ADES, PRIVATE, TOKEN, "cmg_", "example.org", "/v1/", "x-out"]) assert.ok(!held.includes(never), `the log holds ${never}`);
      return { status: response.status, state: response.headers.get("x-context-out"), code: response.headers.get("x-context-out") === "refused" ? JSON.parse(text).error : null, text, response, tries, spent, lines };
    },
  };
  if (approved) assert.deepEqual(await w.approve(), [{ ok: true }, 200]);
  return w;
}

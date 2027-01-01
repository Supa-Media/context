/**
 * A personal workspace on its real object (`WorkspaceStore`), reached through the Worker as a tool and the app reach
 * it, with a files bucket that honours conditional writes. For `planningClose.test.mjs`: fake people and bots only.
 */

import { askedNow } from "./helpers/lastAsked.mjs";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { sha256Hex } from "../src/controlPlane/index.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { DATE_QUIET_MS } from "../src/notes/dateStamp.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { ENABLEMENT_KEY } from "../src/plugins/enablement.js";
import { appsOnHere, areasAndProjectsOnFile } from "./helpers/areasOn.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

/** What the app's typing pause is cut to here, so a case takes a moment and not three seconds. */
const QUIET_MS = 300;
const SECRET = "gateway-secret-for-tests-only-0123456789";
const PWID = "pAlice";
const USER = "uAlice";
const SLUG = "alice";
export const FOLDER = "projects/orbit";
export const ABOUT = `${FOLDER}/about.md`;
export const SHEET = `${FOLDER}/lifecycle.csv`;

const RULES = { etag: "m.1", accessVersion: 1, folders: ["areas", "projects"].map((prefix) => ({ prefix, visibility: "team" })), notes: [] };
const card = (name) => `---\nholder: ${name}\nkind: agent\nbelongs_to: "@ada"\n---\n# ${name}\n`;

/** A files bucket that keeps what is put and refuses a stale `If-Match`; `beforePut` and `beforeGet` run ahead of each save and read. */
function bucket() {
  const kept = new Map();
  const made = { kept, puts: [], beforePut: null, beforeGet: null };
  let version = 0;
  const failed = (status, code) => new Response(`<Error><Code>${code}</Code></Error>`, { status });
  made.fetch = async (request) => {
    const url = new URL(request.url);
    const key = decodeURIComponent(url.pathname);
    if (request.method === "PUT") {
      const body = new Uint8Array(await request.arrayBuffer());
      await made.beforePut?.(key, new TextDecoder().decode(body));
      const want = request.headers.get("if-match");
      if (want !== null && kept.get(key)?.etag !== want) return failed(412, "PreconditionFailed");
      if (request.headers.get("if-none-match") === "*" && kept.has(key)) return failed(412, "PreconditionFailed");
      version += 1;
      kept.set(key, { body, etag: `"v${version}"` });
      made.puts.push({ key, text: new TextDecoder().decode(body) });
      return new Response(null, { status: 200, headers: { etag: `"v${version}"` } });
    }
    if (request.method === "DELETE") {
      kept.delete(key);
      return new Response(null, { status: 204 });
    }
    if (request.method === "GET" && url.searchParams.get("list-type") === "2") return new Response("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>");
    if (request.method === "GET") await made.beforeGet?.(key);
    const found = kept.get(key);
    if (!found) return failed(404, "NoSuchKey");
    return new Response(request.method === "HEAD" ? null : found.body, { status: 200, headers: { etag: found.etag, "content-length": String(found.body.byteLength) } });
  };
  return made;
}

/** Run `work(world)` with the network replaced by the world's bucket, and its log lines kept in `world.lines`. */
export async function inWorld(options, work) {
  const { durableSqlite } = await import("./durableSqlite.mjs");
  const files = bucket();
  const real = { fetch: globalThis.fetch, log: console.log, setTimeout: globalThis.setTimeout };
  const lines = [];
  const failed = [];
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (new URL(request.url).hostname.endsWith("example-files.test")) return await files.fetch(request);
    return new Response("{}", { status: 503 });
  };
  // The typing pauses a case holds open (`world.hold`), so what happens inside one can be tested without a race.
  let held = null;
  globalThis.setTimeout = (run, ms, ...rest) => {
    if (ms === DATE_QUIET_MS && held !== null) return void held.push(() => run(...rest));
    return real.setTimeout(run, ms === DATE_QUIET_MS ? QUIET_MS : ms, ...rest);
  };
  console.log = (line) => {
    try {
      const said = JSON.parse(line);
      if (said.event === "planning_close") lines.push(said);
      // This world has no control plane and no backup copy to write.
      if (/_failed$/.test(said.event) && !["control_plane_failed", "workspace_mirror_failed"].includes(said.event)) failed.push(said);
    } catch {
      // Not a structured line.
    }
  };
  const { ctx, settle } = createWorkerCtx();
  try {
    const { sql, transact } = durableSqlite();
    const env = {
      GATEWAY_SECRET: SECRET,
      CONTROL_PLANE_URL: "https://control.invalid",
      CONTROL_PLANE_SECRET: "x".repeat(40),
      CONTEXT_FORMS_WAKE: "on",
      CONTEXT_LIFECYCLE_PINNED: "on",
      CONTEXT_LIFECYCLE_WAITING_ON: "on",
      CONTEXT_NOTE_DATES: "on",
      CONTEXT_PLANNING_CLOSES: "on",
      ...options.env,
    };
    const pending = [];
    const state = {
      id: { toString: () => PWID },
      storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} },
      waitUntil: (promise) => pending.push(Promise.resolve(promise).catch(() => {})),
      getWebSockets: () => [],
      acceptWebSocket() {},
      setWebSocketAutoResponse() {},
    };
    let object = new WorkspaceStore(state, env);
    let front = worker;
    const refused = [];
    // Every name is this workspace but an old refresh token's index, which is an object of its own.
    const indexes = new Map();
    const objectOf = (name) => {
      if (!name.startsWith("token:")) return object;
      if (!indexes.has(name)) {
        const own = durableSqlite();
        indexes.set(name, new WorkspaceStore({ ...state, id: { toString: () => name }, storage: { ...state.storage, sql: own.sql, transactionSync: own.transact } }, env));
      }
      return indexes.get(name);
    };
    env.WORKSPACE_STORE = { idFromName: (name) => name, get: (name) => ({ fetch: (request) => objectOf(name).fetch(request).then((answer) => {
      if (answer.status >= 400) refused.push(`${JSON.parse(decodeURIComponent(request.headers?.get?.("x-tex-call") ?? "%7B%7D")).op} ${answer.status}`);
      return answer;
    }) }) };
    const store = object.ready();
    store.rows.pinWorkspace(PWID);
    // Projects and Areas are in use here, unless the case is about a workspace where nobody has chosen.
    if (options.undecided !== true) {
      appsOnHere(store.sql, ["areas", "projects"]);
      files.kept.set(`/bucket-alice/${ENABLEMENT_KEY}`, { body: new TextEncoder().encode(areasAndProjectsOnFile()), etag: '"on"' });
    }

    const token = objectToken("access", PWID, "a".repeat(43));
    const aiToken = objectToken("access", PWID, "b".repeat(43));
    // A connection with full access, for what only the owner may run.
    const ownerToken = objectToken("access", PWID, "c".repeat(43));
    const client = workspaceClient(env, PWID);
    const access = client.access;
    await access.pin(USER);
    await access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role: "owner", groups: [], at: 1 }]);
    const grant = async (grantId, clientId, held) => ({ grantId, clientId, clientName: clientId, workspaceId: PWID, scopes: grantId === "gOwner" ? ["context:read", "context:write", "context:private"] : ["context:read", "context:write"], tokenHash: await sha256Hex(held), refreshHash: await sha256Hex(`${held}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 });
    await access.connections.put([await grant("gApp", "context_console", token), await grant("gClaude", "claude", aiToken), await grant("gOwner", "claude_owner", ownerToken)]);
    await access.setHome(ACCESS_HOMES.OBJECT);
    await access.flags.put({ flags: [], at: 1 });
    await client.setHome("object");
    await client.setEncryption("none");
    await client.rules.put(RULES, "member");

    const notes = {
      "areas/about.md": "---\nrole: areas\n---\n# Areas\n",
      "areas/bots/forge/about.md": card("Forge"),
      "areas/bots/bug-anvil/about.md": card("Bug Anvil"),
      ...options.notes,
    };
    const folders = new Set();
    for (const path of Object.keys(notes)) for (let at = path.indexOf("/"); at > 0; at = path.indexOf("/", at + 1)) folders.add(path.slice(0, at));
    folders.add(FOLDER).add("projects");
    store.rows.put([...folders].map((path, n) => ({ id: `d${n}`, path, kind: "folder", at: 1 })));
    let n = 0;
    for (const [path, text] of Object.entries(notes)) {
      n += 1;
      const noteId = `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
      const storageKey = `notes/${noteId}.md`;
      const { etag } = await store.objects.put(storageKey, text);
      store.rows.put([{ id: `f${n}`, path, noteId, storageKey, etag, uploaded: 1, size: text.length, kind: "file", at: 2 }]);
    }
    store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "owner", groups: [], at: 1 }]);
    store.members.setHome("object");
    store.rows.markBackfilled(1);
    const binding = {
      binding: { workspaceId: PWID, provider: "r2", endpoint: "https://s3.example-files.test", bucket: "bucket-alice", accessKeyId: "key-alice", secretAccessKey: "not-a-secret", capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome: "object", notesBackfilledAt: 1, status: "active" },
      searchIndex: null, meaningIndex: null, encryptionKey: null, rotation: null, noteCap: null, managedEncryption: null, privacy: RULES, idLayout: "keys", features: {}, keyed: true,
    };
    store.binding.put({ sealed: await sealBinding(binding, { secret: SECRET, workspaceId: PWID }), at: Date.now(), epoch: store.binding.get().epoch });

    const post = (address, body, held) =>
      front.fetch(new Request(`https://gateway.test/@${SLUG}${address}`, { method: "POST", headers: { authorization: `Bearer ${held}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body) }), env, ctx);
    const settled = async () => {
      await settle();
      while (pending.length) await Promise.all(pending.splice(0));
    };
    const tool = async (name, args, held = aiToken) => {
      const response = await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, held);
      const raw = await response.text();
      const body = JSON.parse(raw.startsWith("{") ? raw : raw.split("\n").find((line) => line.startsWith("data: ")).slice(6));
      return { text: body.result?.content?.[0]?.text ?? raw, isError: body.result?.isError === true || body.error !== undefined };
    };
    const world = {
      env, store, files, lines, settled, tool, post, token, ownerToken, refused, failed,
      alarm: async () => {
        await object.alarm();
        await settled();
      },
      /** Another build of the gateway put live over the same stored data: the object wakes again from what it kept. */
      deploy: async (build) => {
        await settled();
        object = new build.WorkspaceStore(state, env);
        front = build.worker;
        return object.ready();
      },
      /** A tool's save, and everything it sets off behind the answer. */
      write: async (args) => {
        const answer = await tool("write", args);
        assert.equal(answer.isError, false, answer.text);
        await settled();
        return answer;
      },
      /** The app's whole-note save, as the editor's queue sends it. */
      app: async (path, text) => {
        const opened = await (await post("/files/read", { path }, token)).json();
        const response = await post("/files/write", { workspaceId: PWID, path, text, ...(opened.etag ? { expectedEtag: opened.etag } : {}) }, token);
        assert.equal(response.status, 200, await response.clone().text());
        return await response.json();
      },
      /** The editor's live save, as a typing pause sends it. */
      typed: async (path, text) => {
        const opened = await (await post("/collaboration", { path }, token)).json();
        const response = await post("/collaboration", { path, replacement: { expectedEtag: opened.etag, text } }, token);
        assert.equal(response.status, 200, await response.clone().text());
      },
      /** Hold every typing pause that starts from now; the answer ends them all. */
      hold: () => {
        held = [];
        return () => {
          const runs = held;
          held = null;
          for (const run of runs) run();
        };
      },
      /** The sheet held back to the owner, and the person made an editor who can no longer see it. */
      holdSheetBack: async () => {
        await access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "personal", role: "editor", groups: [], at: 2 }]);
        store.members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role: "editor", groups: [], at: 2 }]);
        await client.rules.put({ ...RULES, etag: "m.2", accessVersion: 2, notes: [{ path: SHEET, visibility: "private" }] }, "member");
      },
      /** The open steps' asks, as `bot:step`. */
      asks: () => askedNow(sql).sort((a, b) => (`${a.bot} ${a.step}` < `${b.bot} ${b.step}` ? -1 : 1)).map((row) => `${row.bot}:${row.step}`),
      /** Every save of the project's sheet so far, oldest first. */
      saves: () => files.puts.filter((put) => put.text.startsWith("id,step")).map((put) => put.text),
    };
    world.sheet = () => world.saves().at(-1);
    return await work(world);
  } finally {
    // A case that failed while it held the pauses must not wait for them for ever.
    for (const run of held?.splice(0) ?? []) run();
    held = null;
    await settle();
    globalThis.fetch = real.fetch;
    console.log = real.log;
    globalThis.setTimeout = real.setTimeout;
  }
}

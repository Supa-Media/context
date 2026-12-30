import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MCP = join(dirname(fileURLToPath(import.meta.url)), "..");
const fromWrangler = createRequire(createRequire(join(MCP, "package.json")).resolve("wrangler/package.json"));
const { build } = fromWrangler("esbuild");
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");

// Only one operation runs at a time so a concurrent request cannot collect another's SQL.
const WORKER = `
import { WorkspaceStore as Real } from "./src/workspaceStore.js";
import { readDocument } from "@context/collaboration";
import { engineStore, serveCollabReplace } from "./src/workspaceStore/collabReplace.js";
import { serveBotSpend } from "./src/workspaceStore/botSpend.js";
import { serveLogins } from "./src/workspaceStore/loginRuns.js";
let seen = null;
const over = (target, own) =>
  new Proxy(target, {
    get(of, key) {
      if (key in own) return own[key];
      const value = Reflect.get(of, key, of);
      return typeof value === "function" ? value.bind(of) : value;
    },
  });
export class WorkspaceStore extends Real {
  constructor(state, env) {
    const real = state.storage.sql;
    const sql = over(real, {
      exec: (query, ...binds) => {
        const cursor = real.exec(query, ...binds);
        seen?.push([query, cursor]);
        return cursor;
      },
    });
    super(over(state, { storage: over(state.storage, { sql }) }), env);
  }
  async fetch(request) {
    if (new URL(request.url).pathname !== "/measure") return await super.fetch(request);
    const store = this.ready();
    const { sql, machines, rows, members, access, objects } = store;
    rows.pinWorkspace("ws_big");
    rows.setHome("object");
    rows.setEncryption("none");
    rows.markBackfilled(1);
    rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "notes", visibility: "team" }], notes: [] }, "member");
    members.setHome("object");
    members.put("members", [{ userId: "acct-p0", personalWorkspaceId: "ws_0", role: "owner", groups: [], at: 1 }]);
    access.put({ version: 1, rows: [], pending: [] });
    const out = {};
    const measure = async (name, work) => {
      seen = [];
      const result = await work();
      const changes = {};
      let writes = 0,
        reads = 0;
      for (const [q, c] of seen) {
        writes += c.rowsWritten;
        reads += c.rowsRead;
        if (c.rowsWritten) changes[q.slice(0, 45)] = (changes[q.slice(0, 45)] || 0) + c.rowsWritten;
      }
      seen = null;
      out[name] = { writes, reads, changes };
      return result;
    };
    const path = "notes/plan.md",
      noteId = "0199a000-0000-7000-8000-000000000001",
      key = "notes/" + noteId + ".md";
    const original = await objects.put(key, "# Plan");
    rows.put([{ id: "row-1", noteId, path, kind: "file", storageKey: key, etag: original.etag, size: 6, at: 1, uploaded: 1 }]);
    let doc = await readDocument(engineStore(objects, { path, noteId, key }).store, path);
    for (let i = 0; i < 3; i++) {
      if (i === 1) sql.exec("UPDATE ws_project_dirty SET tries=4,next_at=1000 WHERE key=?", key);
      const ans = await measure("collab" + i, () =>
        serveCollabReplace(store, {
          workspaceId: "ws_big",
          path,
          key,
          noteId,
          expectedEtag: doc.etag,
          text: "# Plan " + i,
          record: { at: Date.now() },
        }),
      );
      const dirty = sql.exec("SELECT tries,next_at FROM ws_project_dirty WHERE key=?", key).one();
      if (dirty.tries || dirty.next_at) throw new Error("index retry not rearmed");
      if (!ans.recorded || ans.result.text !== "# Plan " + i) throw new Error(JSON.stringify(ans));
      doc = ans.result;
    }
    const machineId = "m",
      runId = "r";
    const now = Date.now();
    const logins = { ownerId: "acct-p0", environment: "lab", bot: "example", version: "a".repeat(64) };
    sql.exec(
      "INSERT INTO ws_machines (id,row,at) VALUES ('m',?,?)",
      JSON.stringify({
        id: machineId,
        ownerId: logins.ownerId,
        bots: "mine",
        dedicated: true,
        service: true,
        os: "linux",
        loginEnvironment: "lab",
      }),
      now,
    );
    sql.exec("INSERT INTO ws_login_approvals (owner,bot,version,at) VALUES (?,?,?,?)", logins.ownerId, logins.bot, logins.version, now);
    sql.exec(
      "INSERT INTO ws_machine_runs (run,machine,job,chat,owner,state,row,at) VALUES ('r','m','j','c',1,'running',?,?)",
      JSON.stringify({ runId, machineId, logins, deadline: now + 60000, kind: "helper", grantHash: "a".repeat(64) }),
      now,
    );
    const live = await measure("live", () => serveLogins(machines, { act: "live", machineId, runId }));
    const nonce = await measure("nonce", () => machines.logins.once(machineId, "b".repeat(22)));
    const replay = await measure("replay", () => machines.logins.once(machineId, "b".repeat(22)));
    if (!live.ok || !nonce || replay) throw new Error("login or replay mismatch");
    await measure("run", () => machines.update(runId, { cacheWindow: { calls: 1, recent: [[1000, 1200]] } }));
    const fields = {
      act: "settle",
      audience: "member",
      own: true,
      runId,
      nonce: "a".repeat(22),
      cardId: "card",
      ownerId: "acct-p0",
      version: "v",
      microUsd: 7,
      tokens: { fresh: 3, cacheWrite: 0, cacheRead: 5, output: 2 },
    };
    const settle = () =>
      serveBotSpend({ ...store, areaRoutines: { bots: { agentCacheFloor: () => 50 } } }, "ws.botspend.flash", fields, {}, now);
    settle();
    for (let i = 0; i < 2; i++) {
      fields.nonce = ("" + i).repeat(22);
      sql.exec(
        "INSERT INTO ws_flash_charges (run,nonce,bot,owner,version,attribution,started,status) VALUES ('r',?,'card','acct-p0','v',?,?,'pending')",
        fields.nonce,
        JSON.stringify({ projects: ["BIG-1"], part: "helper" }),
        now,
      );
      const ans = await measure("settle" + i, settle);
      if (ans.status !== "settled") throw new Error(JSON.stringify(ans));
    }
    await measure("duplicate", settle);
    if (machines.run(runId).cacheWindow.calls !== 3) throw new Error("cache count mismatch");
    machines.update(runId, {}, "ended");
    if ((await serveLogins(machines, { act: "live", machineId, runId })).ok) throw new Error("ended run still live");
    return Response.json(out);
  }
}
export default { fetch: (request, env) => env.WORKSPACE_STORE.get(env.WORKSPACE_STORE.idFromName("ws_big")).fetch(request) };
`;

test("each metered write touches only the rows needed for its change", async (t) => {
  const bundle = await build({
    stdin: { contents: WORKER, resolveDir: MCP, loader: "js" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:*"],
    loader: { ".wasm": "empty" },
    logLevel: "silent",
  });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-08-01",
      compatibilityFlags: ["nodejs_compat"],
      bindings: {
        GATEWAY_SECRET: "a".repeat(32),
        CONTEXT_MAIL_ROWS: "on",
        CONTEXT_UNIFIED_INBOX: "on",
        CONTEXT_ORG_CORE: "on",
        CONTEXT_POSITION_ACTOR_LINKS: "on",
        CONTEXT_POSITION_NUMBERS: "on",
        CONTEXT_PROJECT_INDEX: "serve",
      },
      durableObjects: { WORKSPACE_STORE: { className: "WorkspaceStore", useSQLite: true } },
    }),
  );
  t.after(() => mf.dispose());
  const answers = await (await mf.dispatchFetch("https://local.invalid/measure")).json();
  // Before this change a warm save, nonce, run update and warm settlement wrote 16, 3, 3 and 8 rows.
  assert.deepEqual(
    Object.fromEntries(["collab2", "live", "nonce", "replay", "run", "settle1", "duplicate"].map((k) => [k, answers[k].writes])),
    { collab2: 12, live: 0, nonce: 2, replay: 0, run: 2, settle1: 7, duplicate: 0 },
  );
});

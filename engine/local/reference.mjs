// Single-workspace, local-only replay. Use a fresh directory for each run.
import { DatabaseSync } from "node:sqlite";
import { createReadStream, openSync, writeSync, closeSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { savepoints } from "../../apps/mcp/test/durableSqlite.mjs";

let attemptedNetwork = false;
globalThis.fetch = async () => {
  attemptedNetwork = true;
  throw new Error("Offline benchmark");
};
const { WorkspaceStore } = await import("../../apps/mcp/src/workspaceStore.js");
const { workspaceClient } =
  await import("../../apps/mcp/src/workspaceStore/api.js");

const dir = process.argv[2];
if (!dir) throw new Error("Usage: node reference.mjs DATA_DIR");
process.umask(0o077);
const database = join(dir, "js.sqlite");
closeSync(openSync(database, "wx"));
const db = new DatabaseSync(database);
db.exec(
  "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON",
);
const output = openSync(join(dir, "js.jsonl"), "wx");

// As in durableSqlite.mjs, with a persistent file and native savepoints.
const cache = new Map();
const sql = {
  exec(query, ...binds) {
    if (!cache.has(query)) cache.set(query, db.prepare(query));
    const statement = cache.get(query);
    if (/^\s*(SELECT|EXPLAIN|PRAGMA)\b/i.test(query)) {
      const rows = statement.all(...binds);
      return { toArray: () => rows };
    }
    statement.run(...binds);
    return { toArray: () => [] };
  },
};
let alarm = null;
const pending = [];
const state = {
  storage: {
    sql,
    transactionSync: savepoints(sql),
    sync: async () => {},
    getAlarm: async () => alarm,
    setAlarm: async (at) => {
      alarm = at;
    },
  },
  waitUntil: (promise) => pending.push(promise),
  getWebSockets: () => [],
  acceptWebSocket() {},
  setWebSocketAutoResponse() {},
};
const object = new WorkspaceStore(state, {});
const env = {
  WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => object },
};
let workspaceId;
let client;
async function invoke(op, q) {
  if (q.workspaceId !== undefined && workspaceId === undefined) {
    workspaceId = q.workspaceId;
    client = workspaceClient(env, workspaceId);
  }
  if (q.workspaceId !== undefined && q.workspaceId !== workspaceId)
    throw new Error("Unexpected workspace");
  switch (op) {
    case "put": {
      const bucket = client ?? workspaceClient(env, "offline");
      const value = await bucket.bodies.put(q.key, q.text, q.options);
      return (
        value && {
          text: q.text,
          etag: value.etag,
          size: value.size,
          contentType: value.httpMetadata?.contentType ?? value.contentType,
        }
      );
    }
    case "ws.rows.put":
      return client.rows.put(q.rows);
    case "ws.rules.put":
      return client.rules.put(q.rules, q.audience);
    case "ws.read":
      return client.read(q);
    case "ws.visible":
      return { visible: await client.visible(q) };
    case "ws.rows.get":
      return client.rows.get(q.ids);
    case "ws.rows.lookup":
      return client.rows.lookup(q);
    case "ws.rows.resolve":
      return client.rows.resolve(q);
    default:
      throw new Error("Unsupported fixture operation");
  }
}

try {
  for await (const line of createInterface({
    input: createReadStream(join(dir, "workload.jsonl")),
    crlfDelay: Infinity,
  })) {
    if (!line.trim()) continue;
    const { op, query, options } = JSON.parse(line);
    if (Object.keys(options ?? {}).length)
      throw new Error("Custom fixture options unsupported");
    const start = process.hrtime.bigint();
    let outcome;
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = await invoke(op, query);
      while (pending.length) await Promise.all(pending.splice(0));
      db.exec("COMMIT");
      outcome = { ok: true, result };
    } catch (error) {
      db.exec("ROLLBACK");
      outcome = { ok: false, error: error.name };
    }
    outcome.us = Number(process.hrtime.bigint() - start) / 1000;
    if (attemptedNetwork) throw new Error("Network request attempted");
    writeSync(output, JSON.stringify(outcome) + "\n");
  }
} finally {
  closeSync(output);
  db.close();
}

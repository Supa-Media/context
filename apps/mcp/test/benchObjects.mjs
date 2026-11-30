/**
 * The search bench's standing objects for its tests (`src/searchBench/`): each a `BenchStore` over an in-memory SQLite,
 * a plan for a toy world, and a scripted model. Context's own fixture: the bench's cases and runner live with the Lab
 * in Supa-Media/tex, and reach the bench over HTTP.
 */
import { DatabaseSync } from "node:sqlite";

import { BenchStore } from "../src/searchBench/store.js";
import { benchUserOf } from "../src/searchBench/world.js";
import { MEANING_DIMENSIONS, MEANING_MODEL } from "../src/search/meaning/embed.js";

/** An object's SQLite, in memory, as a Durable Object's `sql`, with `deleteAll`'s table drop. */
function objectSqlite() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...values) {
      // A Durable Object's SQL takes an ArrayBuffer for a blob; node's takes bytes.
      const binds = values.map((value) => (value instanceof ArrayBuffer ? new Uint8Array(value) : value));
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  const transact = (work) => {
    db.exec("BEGIN");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  const dropAll = () => {
    // Virtual tables first: dropping one drops its shadow tables with it.
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY sql LIKE 'CREATE VIRTUAL%' DESC").all()) db.exec(`DROP TABLE IF EXISTS "${name}"`);
  };
  return { sql, transact, dropAll };
}

/** Bench objects by name. `alarms` keeps the time each object last armed its alarm, for a test to run them. */
export function namespace(env) {
  const objects = new Map();
  const alarms = new Map();
  return {
    objects,
    alarms,
    idFromName: (name) => ({ name, toString: () => name }),
    get(id) {
      if (!objects.has(id.name)) {
        const { sql, transact, dropAll } = objectSqlite();
        let gate = Promise.resolve();
        const state = {
          id,
          storage: {
            sql,
            transactionSync: transact,
            sync: async () => {},
            getAlarm: async () => null,
            setAlarm: async (at) => void alarms.set(id.name, at),
            deleteAlarm: async () => void alarms.delete(id.name),
            deleteAll: async () => dropAll(),
          },
          // One call at a time, as a Durable Object holds its input gate (Tex's side of the object, `texHost.js`).
          blockConcurrencyWhile: (run) => {
            const turn = gate.then(run);
            gate = turn.catch(() => {});
            return turn;
          },
          getWebSockets: () => [],
          acceptWebSocket() {},
          setWebSocketAutoResponse() {},
          waitUntil() {},
        };
        const object = new BenchStore(state, env);
        objects.set(id.name, { fetch: (request) => object.fetch(request), object });
      }
      return objects.get(id.name);
    },
  };
}

/**
 * The `setup` plan for a world of personal workspaces only (`bench.people` rows with `personal: true`), each under the
 * id `idOf(name)` gives it: its notes' paths, no shared rules, its owner, and each owner's reach.
 */
export function planOf(bench, idOf) {
  const personal = bench.people.filter((row) => row.personal);
  return {
    workspaces: personal.map((row) => ({
      workspaceId: idOf(row.workspace),
      name: row.workspace,
      kind: "personal",
      files: Object.keys(bench.workspaces[row.workspace].files).filter((path) => path.endsWith(".md")),
      rules: { etag: `bench.${row.workspace}`, accessVersion: 1, folders: [], notes: [] },
      members: [{ userId: benchUserOf(row.person), personalWorkspaceId: idOf(row.workspace), role: "owner", groups: [], at: 1 }],
      opens: [],
    })),
    people: personal.map((row) => ({
      person: row.person,
      personalWorkspaceId: idOf(row.workspace),
      userId: benchUserOf(row.person),
      reach: [{ workspaceId: idOf(row.workspace), slug: row.workspace, kind: "personal", role: "owner", groups: [], at: 1 }],
    })),
  };
}

/** A meaning fingerprint from the text's character trigrams: shared words sit close. Plumbing, never quality. */
function fakeEmbedding(text) {
  const vector = new Float64Array(MEANING_DIMENSIONS);
  for (const word of String(text).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
    const padded = ` ${word} `;
    for (let i = 0; i + 3 <= padded.length; i += 1) {
      let hash = 2166136261;
      for (const ch of padded.slice(i, i + 3)) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
      vector[hash % MEANING_DIMENSIONS] += 1;
    }
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  return Array.from(vector, (value) => value / norm);
}

/** The models search asks: the meaning model and the reranker (the share of the query's words each text holds). */
export function fakeAi() {
  return {
    async run(model, input) {
      if (model === MEANING_MODEL) {
        const texts = Array.isArray(input?.text) ? input.text : [];
        return { shape: [texts.length, MEANING_DIMENSIONS], data: texts.map(fakeEmbedding) };
      }
      if (model === "@cf/baai/bge-reranker-base") {
        const terms = String(input?.query ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
        const contexts = Array.isArray(input?.contexts) ? input.contexts : [];
        const score = (text) => (terms.length ? terms.filter((t) => String(text).toLowerCase().includes(t)).length / terms.length : 0);
        return { response: contexts.map((c, id) => ({ id, score: score(c?.text ?? "") })) };
      }
      throw new Error(`the bench's search asked an unexpected model: ${model}`);
    },
  };
}

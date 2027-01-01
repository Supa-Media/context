/**
 * The word search's SQL against real FTS5, and the D1 client that still reads an old search database.
 *
 * No network. Cloudflare's D1 HTTP API is a stub here that answers the provider's envelope and **runs the SQL for
 * real**, through `node:sqlite`, which ships the same FTS5 that D1 and a Durable Object run. The queries and the
 * ranking (`search/d1/query.js`, `search/d1/serve.js`) are the ones a workspace's object asks itself; the client is
 * what copies an old database's replay lines out (`history/fromOldDatabase.js`).
 */

import worker from "../../src/index.js";
import {
  CONTROL_PLANE_ORIGIN,
  GATEWAY_SECRET,
  createControlPlaneStub,
  createS3Backend,
} from "../controlPlaneStub.mjs";
import { createWorkerCtx } from "../workerCtx.mjs";
import { createSearchBudget } from "../../src/search/maintain.js";
import {
  CLOUDFLARE_API_BASE,
  D1Error,
  createD1Client,
  failureDetailOf,
  readSearchIndexBinding,
} from "../../src/search/d1/client.js";
import { fillSearchDatabase } from "./fill.mjs";
import { answerFromProjection, searchProjection } from "../../src/search/d1/serve.js";
import { MAX_RESULTS } from "../../src/search/query.js";
import { syncShardedIndex } from "../../src/search/shards.js";
import { storeForBinding } from "../../src/store/factory.js";

export {
  worker,
  CONTROL_PLANE_ORIGIN,
  GATEWAY_SECRET,
  createControlPlaneStub,
  createS3Backend,
  createWorkerCtx,
  createSearchBudget,
  CLOUDFLARE_API_BASE,
  D1Error,
  createD1Client,
  failureDetailOf,
  readSearchIndexBinding,
  answerFromProjection,
  searchProjection,
  MAX_RESULTS,
  syncShardedIndex,
  storeForBinding,
};

/**
 * `node:sqlite` arrived in Node 22.5, and the gateway's CI job pins 22 — so
 * this is present in practice. Its absence is a **failing check with a
 * sentence in it** rather than a silent skip, for the reason
 * `searchD1.test.mjs` gives: a skip removes every privacy property below from
 * the run while the suite still prints ALL PASS.
 */
export let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}

/**
 * The schema the control plane applies, kept in step with `lib/d1.ts`.
 *
 * Copied rather than imported because that file is TypeScript in another app;
 * a drift between the two shows up here as a projection statement failing
 * against a table that does not have the column it names.
 */
export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS notes (
     path TEXT PRIMARY KEY, version TEXT NOT NULL, visibility TEXT NOT NULL,
     title TEXT NOT NULL, uploaded TEXT, chunks INTEGER NOT NULL,
     indexed_at TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS notes_by_visibility ON notes (visibility)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS notes_private_fts USING fts5(
     path UNINDEXED, ord UNINDEXED, title, headings, tags, body,
     tokenize = 'unicode61 remove_diacritics 2'
   )`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS notes_team_fts USING fts5(
     path UNINDEXED, ord UNINDEXED, title, headings, tags, body,
     tokenize = 'unicode61 remove_diacritics 2'
   )`,
  `CREATE TABLE IF NOT EXISTS index_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
];

export const ACCOUNT_ID = "cf-account-0000000000000000example";
export const DATABASE_ID = "db-0000-0000-0000-000000000000";
/** Obviously fake. This repository is public. */
export const API_TOKEN = "d1-write-token-not-a-real-one-0000";

/**
 * D1 refuses a `LIKE` pattern over 50 bytes, which `node:sqlite` happily runs, so this fake refuses one too
 * (https://developers.cloudflare.com/d1/platform/limits/). A long folder path failed in production and passed here.
 */
function refuseLongLike(sql, params = []) {
  if (/\bLIKE\b/i.test(sql) && params.some((each) => typeof each === "string" && each.includes("%") && Buffer.byteLength(each) > 50)) {
    throw new Error("LIKE or GLOB pattern too complex: SQLITE_ERROR");
  }
}

/**
 * Cloudflare's D1 query endpoint, standing on a real SQLite database.
 *
 * Answers the provider's envelope — `{success, result: [{results}]}` — and
 * records every request so a check can assert what was sent and, more to the
 * point, what was not. `fail` makes it answer like a provider having a bad
 * day, which is the only way to test that a search survives one.
 */
/**
 * `open(id)` may hand back a `DatabaseSync` of its own for a database id (a
 * benchmark restores a warmed snapshot from a file); otherwise one is made in
 * memory. The schema is applied either way, and it is written IF NOT EXISTS.
 */
export function createD1Backend({ open } = {}) {
  /*
   * ONE SQLITE PER DATABASE ID IN THE URL, WHICH IS THE POINT.
   *
   * This fake used to hold a single database and answer every request to
   * `CLOUDFLARE_API_BASE` out of it, whatever `databaseId` the URL named. That
   * is a fixture that CANNOT SEE the failure it exists to rule out: a gateway
   * sending one context's query to another context's database would have been
   * answered, correctly, by the only database there was — and every check in
   * this file would have stayed green. The tenancy claim was resting on an
   * apparatus with the leak designed out of it.
   *
   * Now the id in the path selects the database, created on demand with the
   * same schema, and `databaseId` is recorded on every request. Nothing about
   * the single-context checks changes: they all address `DATABASE_ID`, which
   * is `db` below.
   */
  const databases = new Map();
  function dbFor(id) {
    let existing = databases.get(id);
    if (existing === undefined) {
      existing = (typeof open === "function" ? open(id) : undefined) ?? new DatabaseSync(":memory:");
      for (const statement of SCHEMA) existing.exec(statement);
      databases.set(id, existing);
    }
    return existing;
  }
  /** `…/d1/database/<id>/query`, or `null` for a URL that is not one. */
  function databaseIdFrom(url) {
    const match = /\/d1\/database\/([^/]+)\/query/.exec(String(url));
    return match ? decodeURIComponent(match[1]) : null;
  }
  const db = dbFor(DATABASE_ID);
  const requests = [];
  const state = { fail: null, refuseBatch: false };

  async function handle(url, init = {}) {
    const body = init.body ? JSON.parse(init.body) : {};
    const databaseId = databaseIdFrom(url);
    // A batch is one request: recorded once, with every statement's SQL, so a
    // check reading `sql` still sees what was sent and a count still counts
    // round trips.
    const statements = Array.isArray(body.batch) ? body.batch : null;
    requests.push({
      url,
      databaseId,
      authorization: init.headers?.Authorization ?? null,
      redirect: init.redirect ?? null,
      sql: statements ? statements.map((entry) => entry.sql).join(";\n") : body.sql,
      params: statements ? statements.flatMap((entry) => entry.params ?? []) : body.params,
      batch: statements ? statements.length : 0,
    });
    if (state.fail) {
      return new Response(
        JSON.stringify({
          success: false,
          // Provider text that names an account and a database, on purpose:
          // nothing here may reach a log, an error or a caller.
          errors: [{ code: 7403, message: `D1 database ${DATABASE_ID} on account ${ACCOUNT_ID} is not authorized` }],
        }),
        { status: state.fail, headers: { "Content-Type": "application/json" } },
      );
    }
    if (statements) {
      if (state.refuseBatch) {
        return new Response(JSON.stringify({ success: false, errors: [] }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      // D1 runs a batch as one transaction: all of it lands or none does.
      const target = dbFor(databaseId ?? DATABASE_ID);
      const result = [];
      try {
        target.exec("BEGIN");
        for (const entry of statements) {
          refuseLongLike(entry.sql, entry.params);
          result.push({
            results: target.prepare(entry.sql).all(...(entry.params ?? [])),
            success: true,
          });
        }
        target.exec("COMMIT");
      } catch (error) {
        target.exec("ROLLBACK");
        return new Response(
          JSON.stringify({ success: false, errors: [{ message: String(error?.message) }] }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ success: true, result }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    let results = [];
    try {
      refuseLongLike(body.sql, body.params);
      // A URL this fake cannot read addresses the default database and is
      // recorded as `null`, so a malformed endpoint shows up as a failed
      // tenancy check rather than as a silently served query.
      results = dbFor(databaseId ?? DATABASE_ID)
        .prepare(body.sql)
        .all(...(body.params ?? []));
    } catch (error) {
      return new Response(
        JSON.stringify({ success: false, errors: [{ message: String(error?.message) }] }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ success: true, result: [{ results, success: true }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  function install() {
    const previous = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.startsWith(CLOUDFLARE_API_BASE)) return handle(url, init);
      return previous ? previous(input, init) : new Response("", { status: 404 });
    };
    return () => {
      globalThis.fetch = previous;
    };
  }

  return {
    db,
    dbFor,
    requests,
    state,
    install,
    handle,
    rows: (sql, params = []) => db.prepare(sql).all(...params),
    rowsIn: (id, sql, params = []) => dbFor(id).prepare(sql).all(...params),
    close: () => {
      for (const database of databases.values()) database.close();
    },
  };
}

export const DESCRIPTOR = {
  databaseId: DATABASE_ID,
  accountId: ACCOUNT_ID,
  apiToken: API_TOKEN,
  state: "backfilling",
};

/** A database holding `notes` (path to text) at one tier, and a client that asks it. */
export function filledDatabase(notes, visibility = "team") {
  const backend = createD1Backend();
  const client = createD1Client(DESCRIPTOR, { fetchImpl: (url, init) => backend.handle(url, init) });
  fillSearchDatabase(backend.db, Object.entries(notes).map(([path, content]) => ({ path, content, visibility })));
  return { backend, client };
}

/**
 * The storage endpoint the worlds built on this file share.
 */
export const S3_ENDPOINT = "https://s3.example-projection.test";

/**
 * A manifest with both tiers really in play: `1-projects` and the root are
 * team, everything else — `2-areas/health` included — falls to the private
 * default. A fixture where every note is one tier could not tell a projection
 * that reads the privacy engine from one that writes everything to whichever
 * table it saw first.
 */
export const PRIVACY_MANIFEST =
  "---\nrole: privacy-manifest\n---\n\n" +
  "<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\n" +
  "folder_defaults:\n  1-projects: team\n\nnote_overrides:\n  # none\n```\n\n" +
  "<!-- END BRAIN PRIVACY RULES -->\n";

export function s3Binding(bucket, searchIndex) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLEPRJ",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEPRJ",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    status: "active",
    ...(searchIndex ? { searchIndex } : {}),
  };
}

/**
 * The word search's SQL against real FTS5.
 *
 * No network: the SQL runs for real through `node:sqlite`, which ships the same FTS5 a Durable Object runs. The
 * queries and the ranking (`search/d1/query.js`, `search/d1/serve.js`) are the ones a workspace's object asks itself.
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

/** The word index's tables, as `workspaceStore/searchIndex.js` keeps them. */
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

/**
 * Cloudflare's SQLite refuses a `LIKE` pattern over 50 bytes, which `node:sqlite` happily runs, so this refuses one too
 * (https://developers.cloudflare.com/durable-objects/platform/limits/). A long folder path failed in production and passed here.
 */
function refuseLongLike(sql, params = []) {
  if (/\bLIKE\b/i.test(sql) && params.some((each) => typeof each === "string" && each.includes("%") && Buffer.byteLength(each) > 50)) {
    throw new Error("LIKE or GLOB pattern too complex: SQLITE_ERROR");
  }
}

/**
 * Word tables holding `notes` (path to text) at one tier, and a client that asks them. `requests` is every call the
 * client was made, one for a `queryAll` however many statements it carries, so a check can count round trips.
 */
export function filledDatabase(notes, visibility = "team") {
  const db = new DatabaseSync(":memory:");
  for (const statement of SCHEMA) db.exec(statement);
  const requests = [];
  const run = ({ sql, params = [] }) => {
    refuseLongLike(sql, params);
    return db.prepare(sql).all(...params);
  };
  const ask = async (statements) => {
    requests.push({ batch: statements.length, sql: statements.map(({ sql }) => sql).join(";\n"), params: statements.flatMap(({ params = [] }) => params) });
    return statements.map(run);
  };
  const client = {
    query: async (sql, params) => (await ask([{ sql, params }]))[0],
    queryAll: ask,
  };
  fillSearchDatabase(db, Object.entries(notes).map(([path, content]) => ({ path, content, visibility })));
  return { backend: { db, requests, close: () => db.close() }, client };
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

export function s3Binding(bucket) {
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
  };
}

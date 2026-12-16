/**
 * Orient names every action search and fetch can take, and each one it names routes where it says.
 *
 * Dec 13, 2026, 10:41 AM ET: Tex read orient's tool list, saw search as `query, args: object`, and told a group chat
 * it had no grep or glob. The list now carries each tool's actions by name (`orient/searchFetchActions.js`); these
 * checks keep it from drifting from `v2SearchFetch.cjs`, the code that routes them.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted.
 *
 * 1. **The glob row removed** — "every route of the translation is a row" fails on `glob`, and the tool-list check
 *    fails on `glob` missing from search's actions line.
 * 2. **A row's arg the route does not take (`files` added to glob)** — "each row routes" fails with the refusal.
 * 3. **The actions line dropped from `toolLine`** — the tool-list checks fail.
 */

import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { translateFetch, translateSearch } from "../src/tools/v2/searchFetch.js";
import { FETCH_ACTIONS, ROUTED_ACTIONS, SEARCH_ACTIONS, findSearchFetchAction, rowManual } from "../src/orient/searchFetchActions.js";
import { toolsManual } from "../src/orient/manual.js";
import { ACTIONS } from "../src/tools/v2/actions.js";

const SOURCE = readFileSync(new URL("../../../packages/shared/src/texContract/v2SearchFetch.cjs", import.meta.url), "utf8");

/** The call a row names, with every arg it says it takes set. */
function fullCall(row) {
  const args = { ...(row.call.args ?? {}) };
  for (const key of row.args) if (args[key] === undefined) args[key] = key === "limit" ? 5 : "x";
  return Object.keys(args).length ? { ...row.call, args } : row.call;
}

test("each search row routes to its action and takes every arg it names", () => {
  for (const row of SEARCH_ACTIONS) {
    const out = translateSearch(fullCall(row));
    assert.equal(out.error, undefined, `${row.name}: ${out.error}`);
    assert.equal(out.action, row.action, row.name);
  }
});

test("each fetch row routes to its action and takes every arg it names", () => {
  for (const row of FETCH_ACTIONS) {
    const out = translateFetch(fullCall(row));
    assert.equal(out.error, undefined, `${row.name}: ${out.error}`);
    assert.equal(out.action, row.action, row.name);
  }
});

test("every route of the translation is a row", () => {
  const searchBody = SOURCE.slice(SOURCE.indexOf("function translateSearch"), SOURCE.indexOf("const KEYWORDS"));
  const rest = SOURCE.slice(SOURCE.indexOf("const KEYWORDS"));
  const labels = (text) => new Set([...text.matchAll(/(?<!\{ )action: "([a-z_]+)"/g)].map((match) => match[1]));
  for (const action of labels(searchBody)) assert.ok(ROUTED_ACTIONS.search.has(action), `search's ${action} has no row`);
  for (const action of labels(rest)) assert.ok(ROUTED_ACTIONS.fetch.has(action), `fetch's ${action} has no row`);
});

test("orient's tool list names every action on its tool's own line, grep and glob first among search's", async () => {
  const manual = await toolsManual(null, "private");
  const toolBlock = (name) => {
    const start = manual.indexOf(`\n- ${name} — `);
    assert.ok(start !== -1, `${name} is listed`);
    const end = manual.indexOf("\n- ", start + 1);
    return manual.slice(start, end === -1 ? manual.indexOf("\n\n", start + 1) : end);
  };
  const actionsLine = (name) => /\n {2}actions: (.*)/.exec(toolBlock(name))?.[1].split(" · ") ?? [];
  for (const row of SEARCH_ACTIONS) assert.ok(actionsLine("search").includes(row.name), `search names ${row.name}`);
  for (const row of FETCH_ACTIONS) assert.ok(actionsLine("fetch").includes(row.name), `fetch names ${row.name}`);
  for (const family of ["write", "manage", "send"]) {
    for (const name of Object.keys(ACTIONS[family])) {
      if (!manual.includes(`  - ${name} — `)) continue; // held back from this scope or this connection
      assert.ok(actionsLine(family).includes(name), `${family} names ${name}`);
    }
  }
  // The rows used most carry their line right there, before the long sections below.
  assert.match(toolBlock("search"), /\n {4}- grep — args `\{ grep: true \}`/);
  assert.match(toolBlock("search"), /\n {4}- glob — args `\{ glob: true \}`/);
  assert.match(toolBlock("fetch"), /\n {4}- notes: — /);
  assert.ok(manual.indexOf("- grep — args") < manual.indexOf("## Actions"));
});

test("orient about: names a search or fetch action and answers it in full", () => {
  const grep = findSearchFetchAction("grep");
  assert.equal(grep.tool, "search");
  const text = rowManual(grep);
  assert.match(text, /^# grep/);
  assert.match(text, /How to call it: `search \{"query":"Dr. Patel","args":\{"grep":true\}\}`/);
  assert.equal(findSearchFetchAction("calendar:").tool, "fetch");
  assert.equal(findSearchFetchAction("nothing"), null);
});

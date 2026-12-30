/**
 * A note is written to the search database in one request, not five.
 *
 * Every note is at least five statements (three deletes, the `notes` row, a
 * row per chunk), and each was its own HTTPS request to Cloudflare's API,
 * which allows about 1,200 requests per five minutes per token. A 17,000-note
 * context sat at "53% indexed" for hours of rate limiting. D1 takes
 * `{batch: [...]}` and runs it as one transaction.
 *
 * Sabotage, as measured: `runAll` never batching reddens "one request" and
 * "falls back to one statement per request" (the count includes the batch);
 * a refused batch thrown instead of falling back takes down the whole
 * projection suite with REFUSED; dropping the result-count check reddens
 * "answered short".
 */

import {
  CURSOR_KEY,
  DESCRIPTOR,
  createD1Backend,
  createD1Client,
  createSearchBudget,
  noteStore,
  projectPass,
} from "./fixtures.mjs";
import { D1_BATCH_STATEMENTS, D1_GROUP_BYTES, D1_RESPONSE_BYTE_CAP, groupStatements } from "../../src/search/d1/client.js";
import { projectNote, upsertStatements } from "../../src/search/d1/project.js";

function noteStatements(path, content) {
  return upsertStatements(
    path,
    projectNote(path, { version: "v1", uploaded: null, visibility: "team", content }),
  );
}

import { withIdLayout } from "../../src/store/idLayout.js";

export async function runBatchingChecks(check) {
  {
    const backend = createD1Backend();
    const client = createD1Client(DESCRIPTOR, { fetchImpl: (u, i) => backend.handle(u, i) });
    const key = n => "notes/0199a000-0000-7000-8000-" + String(n).padStart(12, "0") + ".md";
    const census = new Map([["a.md", "v-" + key(1)], ["b.md", "v-" + key(2)], ["moved.md", "before"]]);
    const bodies = noteStore({ [key(1)]: "first", [key(2)]: "second", [key(3)]: "private after move" });
    const calls = [];
    const unexpected = () => { throw Error("unexpected write"); };
    const store = withIdLayout(bodies, {
      lookup: unexpected, wrote: unexpected, adopt: unexpected, removed: unexpected,
      lookupRead: async paths => {
        calls.push(paths);
        return { keyed: true, notes: Object.fromEntries(paths.map(path => [
          path, { state: "keyed", key: key(path === "a.md" ? 1 : path === "b.md" ? 2 : 3), etag: census.get(path) },
        ])) };
      },
    });
    const result = await projectPass(store, client, {
      census, visibilityOf: path => path === "a.md" ? "private" : "team", budget: createSearchBudget(200),
    });
    check("a search window asks once for three keys and drops the body edited after a move", result.projected === 2 &&
      calls.length === 1 && calls[0].length === 3 && bodies.reads.length === 3);
    check("the private note never enters the team index", backend.rows("SELECT count(*) AS n FROM notes_team_fts")[0].n === 1);
    backend.close();
  }

  {
    const backend = createD1Backend();
    const client = createD1Client(DESCRIPTOR, { fetchImpl: (u, i) => backend.handle(u, i) });
    const statements = noteStatements("1-projects/batched.md", "# Batched\n\nkoala ledger\n");
    const before = backend.requests.length;
    const { applied } = await client.runAll(statements);
    const sent = backend.requests.slice(before);
    check("a note's statements go out as one request", sent.length === 1 && sent[0].batch === statements.length);
    check("and every one of them applied", applied === statements.length);
    const rows = backend.rows("SELECT path FROM notes WHERE path = ?", ["1-projects/batched.md"]);
    check("and the note is really there", rows.length === 1);
    backend.close();
  }

  {
    // Reads in one batch are each bounded on their own: six reads of a large workspace answer more than one read's
    // cap, and that is one request, not a refused batch asked again statement by statement (2026-11-22).
    const row = { path: "a.md", body: "x".repeat(Math.ceil(D1_RESPONSE_BYTE_CAP / 3)) };
    let sent = 0;
    const client = createD1Client(DESCRIPTOR, {
      fetchImpl: async (url, init) => {
        sent += 1;
        const body = JSON.parse(init.body);
        const result = (Array.isArray(body.batch) ? body.batch : [body]).map(() => ({ results: [row, row], success: true }));
        return new Response(JSON.stringify({ success: true, result }), { status: 200, headers: { "Content-Type": "application/json" } });
      },
    });
    const reads = Array.from({ length: 3 }, () => ({ sql: "SELECT path, body FROM notes_team_fts WHERE notes_team_fts MATCH ?", params: ["x"] }));
    const answers = await client.queryAll(reads);
    check("reads answering more than one read's cap together are one request", sent === 1 && answers.length === 3 && answers.every((rows) => rows.length === 2));
    const huge = { path: "b.md", body: "x".repeat(D1_RESPONSE_BYTE_CAP * 2) };
    const bounded = createD1Client(DESCRIPTOR, {
      fetchImpl: async () => new Response(JSON.stringify({ success: true, result: [{ results: [huge], success: true }] }), { status: 200 }),
    });
    let refused = false;
    try {
      await bounded.query("SELECT path, body FROM notes_team_fts WHERE notes_team_fts MATCH ?", ["x"]);
    } catch (error) {
      refused = error?.code === "REFUSED";
    }
    check("and one read over its cap is still refused", refused);
  }

  {
    // A D1 that will not take a batch gets what it always got: one statement
    // per request, and only one refused batch per client, not one per note.
    const backend = createD1Backend();
    backend.state.refuseBatch = true;
    const client = createD1Client(DESCRIPTOR, { fetchImpl: (u, i) => backend.handle(u, i) });
    const first = noteStatements("1-projects/one.md", "# One\n\nwombat\n");
    const second = noteStatements("1-projects/two.md", "# Two\n\nwombat\n");
    await client.runAll(first);
    const afterFirst = backend.requests.length;
    await client.runAll(second);
    const secondRequests = backend.requests.slice(afterFirst);
    check("a refused batch falls back to one statement per request", afterFirst === 1 + first.length);
    check(
      "and is not tried again by the same client",
      secondRequests.length === second.length && secondRequests.every((r) => r.batch === 0),
    );
    const rows = backend.rows("SELECT path FROM notes ORDER BY path");
    check("and both notes still land", rows.length === 2);
    backend.close();
  }

  {
    // An answer that does not account for every statement is not trusted.
    const backend = createD1Backend();
    const client = createD1Client(DESCRIPTOR, {
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        if (Array.isArray(body.batch)) {
          return new Response(JSON.stringify({ success: true, result: [{ results: [], success: true }] }), {
            status: 200,
          });
        }
        return backend.handle(url, init);
      },
    });
    const statements = noteStatements("1-projects/short.md", "# Short\n\nquoll\n");
    const { applied } = await client.runAll(statements);
    const rows = backend.rows("SELECT path FROM notes WHERE path = ?", ["1-projects/short.md"]);
    check("a batch answered short is redone statement by statement", applied === statements.length && rows.length === 1);
    backend.close();
  }

  {
    // A wait-and-retry failure is still that failure, not a reason to stop batching.
    const backend = createD1Backend();
    backend.state.fail = 429;
    const client = createD1Client(DESCRIPTOR, { fetchImpl: (u, i) => backend.handle(u, i) });
    let code = null;
    try {
      await client.runAll(noteStatements("1-projects/limited.md", "# Limited\n\nnumbat\n"));
    } catch (error) {
      code = error.code;
    }
    check("a rate-limited batch is reported as rate limited", code === "RATE_LIMITED");
    backend.close();
  }

  {
    // A whole window still uses bounded requests, not one per statement.
    // Reject the transaction size that timed out in production.
    const backend = createD1Backend();
    const client = createD1Client(DESCRIPTOR, {
      fetchImpl: (url, init) => {
        const body = JSON.parse(init.body);
        if (Array.isArray(body.batch) && body.batch.length > 25) {
          return new Response(JSON.stringify({ success: false, errors: [] }), { status: 503 });
        }
        return backend.handle(url, init);
      },
    });
    const notes = {};
    const census = new Map();
    for (let n = 0; n < 60; n += 1) {
      const path = `1-projects/w${String(n).padStart(2, "0")}.md`;
      notes[path] = `# Window ${n}\n\nA bilby, number ${n}.\n`;
      census.set(path, `v${n}`);
    }
    const before = backend.requests.length;
    const result = await projectPass(noteStore(notes), client, {
      census,
      visibilityOf: () => "team",
      budget: createSearchBudget(2_000),
      noteCap: 100,
    });
    const writes = backend.requests.slice(before).filter((r) => r.batch > 0);
    const indexed = backend.rows("SELECT COUNT(*) AS n FROM notes")[0].n;
    check("a pass of 60 notes copies all 60", result.projected === 60 && indexed === 60);
    check("in bounded batches", writes.length > 1 && writes.length < 60 &&
      writes.every((r) => r.batch <= D1_BATCH_STATEMENTS && r.batch <= 25));
    backend.close();
  }

  {
    // A group that does not land leaves the cursor where it was, so the next
    // pass copies those notes again rather than skipping past them.
    const backend = createD1Backend();
    const notes = {};
    const census = new Map();
    for (let n = 0; n < 10; n += 1) {
      const path = `1-projects/c${n}.md`;
      notes[path] = `# Cursor ${n}\n\nA quokka.\n`;
      census.set(path, `v${n}`);
    }
    const client = createD1Client(DESCRIPTOR, {
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        if (Array.isArray(body.batch)) {
          return new Response(JSON.stringify({ success: false, errors: [] }), { status: 503 });
        }
        return backend.handle(url, init);
      },
    });
    const result = await projectPass(noteStore(notes), client, {
      census,
      visibilityOf: () => "team",
      budget: createSearchBudget(2_000),
      noteCap: 100,
    });
    const cursor = backend.rows("SELECT value FROM index_state WHERE key = ?", [CURSOR_KEY]);
    check("a group that fails is reported", result.failure === "UNAVAILABLE");
    check(
      "and the cursor does not move past notes that never landed",
      cursor.length === 0 || cursor[0].value === "",
    );
    backend.close();
  }

  {
    const big = { sql: "INSERT INTO t VALUES (?)", params: ["x".repeat(200_000)] };
    const groups = groupStatements([big, big, big, { sql: "SELECT 1", params: [] }]);
    check(
      "groups are split by size, never above the byte cap unless one statement is",
      groups.length >= 2 &&
        groups.every((g) => g.length === 1 || JSON.stringify(g).length <= D1_GROUP_BYTES + 1_000),
    );
  }
}

/**
 * The search Test Set's object: the sealed search cases and the runs started on them, one object for the whole
 * gateway (`search-test-set:v1`), placed `enam` like every object here. Moved into the gateway from Tex's eval
 * service on 2026-11-29: search is Context's, so the cases it is gated on live in Context's own Worker.
 *
 * Reached only through its door (`door.js`), which lets in main's search Test Set workflows by GitHub OIDC; nothing
 * else in this Worker reads it, and no answer it gives carries a word of a case except the run start, which hands the
 * cases to that workflow. Keys: `case:<id>` (the case), `run:<id>` (a run's pull request, commits, day, the case ids it
 * was handed and its verdict). The cases Tex's eval service held were copied in once on 2026-11-29, over a binding since
 * removed; `imported` records that copy.
 *
 * Self-hosting: leave the `SEARCH_TEST_SET` binding out, and the door answers 501.
 */

import { objectByName } from "../../objectPlace.js";
import { SHA, UNFINISHED_AFTER_MS, dayOf, mayRun, searchCounts, searchProblemWith, searchVerdict } from "./rules.js";

export const SEARCH_TEST_SET_OBJECT = "search-test-set:v1";

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Every value under a prefix, in key order. */
async function valuesUnder(storage, prefix) {
  return [...(await storage.list({ prefix })).values()];
}

export class SearchTestSetObject {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const op = new URL(request.url).pathname.slice(1);
    let body;
    try {
      body = await request.json();
    } catch {
      body = {};
    }
    const now = Date.now();
    if (op === "counts") return json(searchCounts(await this.cases()));
    if (op === "seed") return json(await this.seed(body?.cases, String(body?.ghRun ?? ""), now));
    if (op === "start") {
      const started = await this.start(body ?? {}, now);
      return started.ok ? json({ run: started.run, cases: started.cases }) : json({ error: started.why }, 429);
    }
    if (op === "finish") {
      const done = await this.finish(String(body?.run ?? ""), String(body?.ghRun ?? ""), body?.branch, body?.main);
      return done.ok ? json({ verdict: done.verdict }) : json({ error: done.why }, 404);
    }
    return json({ error: "not_found" }, 404);
  }

  async cases() {
    return valuesUnder(this.state.storage, "case:");
  }

  /** Cases kept where no case has the id, never overwriting one; each checked first. */
  async seed(cases, by, now) {
    const kept = [];
    const skipped = [];
    for (const c of Array.isArray(cases) ? cases : []) {
      const id = String(c?.id ?? "?");
      const problem = searchProblemWith(c);
      if (problem) {
        skipped.push(`${id}: ${problem}`);
        continue;
      }
      if (await this.state.storage.get(`case:${c.id}`)) {
        skipped.push(`${c.id}: already here`);
        continue;
      }
      await this.state.storage.put(`case:${c.id}`, c);
      kept.push(c.id);
    }
    if (kept.length) await this.state.storage.put(`seeded:${now}`, { by, kept: kept.length });
    return { kept, skipped, counts: searchCounts(await this.cases()) };
  }

  /** A run starts: capped, then handed every case. The same GitHub run asking again for the same commit gets its own run back. */
  async start({ pr, sha, base, change, ghRun }, now) {
    pr = Number(pr);
    if (!Number.isInteger(pr) || pr <= 0) return { ok: false, why: "name the pull request" };
    if (!SHA.test(String(sha)) || !SHA.test(String(base))) return { ok: false, why: "name the commit and main's commit in full" };
    const runs = await valuesUnder(this.state.storage, "run:");
    const cases = await this.cases();
    const same = runs.find((r) => r.ghRun === ghRun && r.sha === sha && !r.verdict);
    if (same) return { ok: true, run: same.id, cases };
    const changeId = typeof change === "string" && SHA.test(change) ? change : null;
    const ofPr = runs.filter((r) => r.pr === pr);
    // A commit's run counts once it gave a verdict, or while it may still be running: one that ended with none told
    // nobody anything about the cases, so the commit may run again.
    const may = mayRun({
      commit: runs.filter((r) => r.sha === sha && (r.verdict || r.at > now - UNFINISHED_AFTER_MS)).length,
      pr: new Set(ofPr.map((r) => r.change ?? r.id)).size,
      sameChange: changeId !== null && ofPr.some((r) => r.change === changeId),
      day: runs.filter((r) => r.day === dayOf(now)).length,
    });
    if (!may.ok) return may;
    const id = crypto.randomUUID();
    await this.state.storage.put(`run:${id}`, { id, pr, sha, base, change: changeId, day: dayOf(now), at: now, ghRun, tests: cases.map((c) => c.id), verdict: null });
    return { ok: true, run: id, cases };
  }

  /** The run's ranks come back: scored against the cases it was handed, once. */
  async finish(run, ghRun, branch, main) {
    const row = await this.state.storage.get(`run:${run}`);
    if (!row || row.ghRun !== ghRun) return { ok: false, why: "no such run for this workflow run" };
    if (row.verdict) return { ok: true, verdict: row.verdict };
    const verdict = searchVerdict(row.tests, branch, main);
    await this.state.storage.put(`run:${run}`, { ...row, verdict });
    return { ok: true, verdict };
  }
}

/** Asks the one object to do `op`, or null when the binding is absent. */
export async function askSearchTestSet(env, op, body = {}) {
  const namespace = env?.SEARCH_TEST_SET;
  if (!namespace || typeof namespace.idFromName !== "function") return null;
  return await objectByName(namespace, SEARCH_TEST_SET_OBJECT).fetch(new Request(`https://search-test-set.invalid/${op}`, { method: "POST", body: JSON.stringify(body) }));
}

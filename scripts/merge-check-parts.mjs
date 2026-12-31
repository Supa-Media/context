#!/usr/bin/env node
/**
 * What merge-check.yml's parts hand each other (docs/decisions/testing/ci-pipelines.md, "The merge check runs in parts").
 *
 *   node scripts/merge-check-parts.mjs passed <file>    after a code part passed: notes the commit, the base and the time
 *   node scripts/merge-check-parts.mjs reuse <file>     says `reuse=true` when that part passed on them lately
 *   node scripts/merge-check-parts.mjs wait             the required job: waits for every code part, and fails with one
 *
 * A description edit used to run every test again on the same code: 5 minutes at the median on Dec 31, 2026, and most
 * failed checks that day were about words. GitHub itself keeps a commit's pass when main moves on, so using a part's
 * pass again allows nothing new. Another base branch does: it changes what the diff is. The limit in hours keeps an old draft from landing on a main it never met.
 */
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { CODE_PARTS } from "./precheck-parts.mjs";

export const REUSE_MS = 3 * 60 * 60 * 1000;
const SHA = /^[0-9a-f]{40}$/;

/** Whether a kept note says this part passed on this commit, for this base branch, lately. */
export function reusable(text, { head, base }, now = Date.now()) {
  let kept;
  try {
    kept = JSON.parse(text);
  } catch {
    return false;
  }
  const age = now - kept?.at;
  return SHA.test(head ?? "") && Boolean(base) && kept?.head === head && kept.base === base && age >= 0 && age < REUSE_MS;
}

/** How the parts stand in GitHub's list of this attempt's jobs. Only `success` is a pass, never a skip or a cancel. */
export function standing(jobs, parts = CODE_PARTS) {
  const ends = parts.map((part) => {
    const its = jobs.filter((job) => job.name === part);
    return { part, end: its.length === 1 && its[0].status === "completed" ? String(its[0].conclusion) : its.length > 1 ? "listed twice" : undefined };
  });
  const failed = ends.filter(({ end }) => end !== undefined && end !== "success").map(({ part, end }) => `${part}: ${end}`);
  return { failed, waiting: ends.filter(({ end }) => end === undefined).map(({ part }) => part) };
}

/**
 * How often to ask. The repository's token has 1,000 questions an hour for every job in it, and an answer that did not
 * change (304) is free.
 */
const EVERY_MS = 15_000;
/** Answers in a row that GitHub may fail to give. A question it never answers fails the check. */
const MOST_MISSES = 20;

export async function wait(env, { ask = fetch, rest = (ms) => new Promise((done) => setTimeout(done, ms)), log = console.log } = {}) {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, GH_TOKEN: token } = env;
  if (!repo || !run || !attempt || !token) throw new Error("no run to read");
  const url = `${env.GITHUB_API_URL || "https://api.github.com"}/repos/${repo}/actions/runs/${run}/attempts/${attempt}/jobs?per_page=100`;
  let etag;
  let said;
  for (let misses = 0; misses < MOST_MISSES; await rest(EVERY_MS)) {
    let jobs;
    try {
      const answer = await ask(url, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", ...(etag ? { "if-none-match": etag } : {}) }, signal: AbortSignal.timeout(20_000) });
      if (answer.status === 304) {
        misses = 0;
        continue;
      }
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      ({ jobs } = await answer.json());
      if (!Array.isArray(jobs)) throw new Error("no list of jobs");
      etag = answer.headers.get("etag") ?? undefined;
      misses = 0;
    } catch (error) {
      misses += 1;
      log(`GitHub did not say how the parts stand (${error instanceof Error ? error.message : error}).`);
      continue;
    }
    const { failed, waiting } = standing(jobs);
    if (failed.length > 0) throw new Error(`The merge check failed (${failed.join(", ")}). That job's log says why.`);
    if (waiting.length === 0) return log("Every part passed.");
    if (said !== waiting.join()) log(`Waiting for ${waiting.join(", ")}.`);
    said = waiting.join();
  }
  throw new Error("GitHub did not say how the parts ended. Re-run this job.");
}

async function main([mode, file], env) {
  if (mode === "wait") return wait(env);
  if (!file || (mode !== "passed" && mode !== "reuse")) throw new Error("usage: merge-check-parts.mjs passed <file> | reuse <file> | wait");
  const about = { head: env.HEAD_SHA, base: env.BASE_REF };
  if (mode === "passed") return writeFileSync(file, JSON.stringify({ ...about, at: Date.now() }));
  const again = existsSync(file) && reusable(readFileSync(file, "utf8"), about);
  appendFileSync(env.GITHUB_OUTPUT, `reuse=${again}\n`);
  console.log(again ? "This part passed on this commit already; only the words changed since." : "This part has not passed on this commit lately; it runs.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    await main(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}

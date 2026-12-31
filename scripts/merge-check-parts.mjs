#!/usr/bin/env node
/**
 * What merge-check.yml's parts hand each other (docs/decisions/testing/ci-pipelines.md, "The merge check runs in parts").
 *
 *   node scripts/merge-check-parts.mjs passed <file>    after a code part passed: notes the commit and the time
 *   node scripts/merge-check-parts.mjs reuse <file>     says `reuse=true` when that part passed on this commit lately
 *   node scripts/merge-check-parts.mjs verdict          the last job: fails unless every part succeeded
 *
 * A description edit used to run every test again on the same code: 5 minutes at the median on Dec 31, 2026, and most
 * failed checks that day were about words. GitHub itself keeps a commit's pass when main moves on, so using a part's
 * pass again allows nothing new. The limit in hours keeps an old draft from landing on a main it never met.
 */
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const REUSE_MS = 3 * 60 * 60 * 1000;
/** The jobs the last one waits for. All must be there, and `success`: a skip or a cancel is not a pass. */
export const NEEDED = ["words", "code"];

export function reusable(text, head, now = Date.now()) {
  let kept;
  try {
    kept = JSON.parse(text);
  } catch {
    return false;
  }
  const age = now - kept?.at;
  return /^[0-9a-f]{40}$/.test(head ?? "") && kept?.head === head && age >= 0 && age < REUSE_MS;
}

/** What is wrong with the parts' results, or undefined. */
export function verdict(needs) {
  const wrong = NEEDED.filter((job) => needs?.[job]?.result !== "success").map((job) => `${job}: ${needs?.[job]?.result ?? "missing"}`);
  if (wrong.length === 0) return undefined;
  return wrong.some((line) => line.endsWith("cancelled") || line.endsWith("missing"))
    ? `This run did not finish (${wrong.join(", ")}). A newer push or edit starts a Merge check of its own, and that one decides.`
    : `The merge check failed (${wrong.join(", ")}). The jobs above say why.`;
}

function main([mode, file], env) {
  if (mode === "verdict") {
    const problem = verdict(JSON.parse(env.NEEDS ?? "null"));
    if (problem) throw new Error(problem);
    return console.log("Every part passed.");
  }
  if (!file || (mode !== "passed" && mode !== "reuse")) throw new Error("usage: merge-check-parts.mjs passed <file> | reuse <file> | verdict");
  if (mode === "passed") return writeFileSync(file, JSON.stringify({ head: env.HEAD_SHA, at: Date.now() }));
  const again = existsSync(file) && reusable(readFileSync(file, "utf8"), env.HEAD_SHA);
  appendFileSync(env.GITHUB_OUTPUT, `reuse=${again}\n`);
  console.log(again ? "This part passed on this commit already; only the words changed since." : "This part has not passed on this commit lately; it runs.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    main(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}

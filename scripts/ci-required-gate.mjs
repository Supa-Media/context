#!/usr/bin/env node
/**
 * The required gate: one always-run job per workflow that fails unless every
 * job it needs succeeded, or skipped for a reason its allow-list names and
 * that holds on this run (Patrick, 2026-11-30).
 *
 * GitHub counts a skipped required check as passing, and rulesets have no
 * setting to change that, so a job whose `if:` goes false (on purpose, or by a
 * mis-edit) leaves a required check green that ran nothing. The gate is the
 * one check the ruleset requires instead. Its job has `if: always()` and
 * `needs:` on every job of its workflow, so it always reports:
 *
 *   gate:
 *     name: required gate (<workflow>)
 *     if: always()
 *     needs: [a, b]
 *     steps:
 *       - uses: actions/checkout@v5
 *         with: { sparse-checkout: scripts/ci-required-gate.mjs, sparse-checkout-cone-mode: false }
 *       - env:
 *           NEEDS: ${{ toJSON(needs) }}
 *           DRAFT: ${{ github.event.pull_request.draft == true }}
 *         run: node scripts/ci-required-gate.mjs --allow-skip a=draft --allow-skip b=draft,a.out=false
 *
 * A failed or cancelled job fails the gate. A skipped job fails it unless an
 * `--allow-skip <job>=<reason>[,<reason>]` names it and one of its reasons
 * holds:
 *   draft         this run is for a draft pull request, which cannot merge
 *                 and never enters the merge queue;
 *   <job>.<out>=<value>, <job>.<out>!=<value>
 *                 that needed job succeeded and set that output to that value
 *                 (or to anything but it): a change detector saying the work
 *                 is not needed. A job's `if:` that ANDs two outputs lists
 *                 the negation of each as separate reasons.
 * Anything else, a job missing from NEEDS included, fails. So does NEEDS that
 * does not parse, and an allow-list naming a job the gate does not need.
 *
 *   node --test scripts/ci-required-gate.test.mjs
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** `--allow-skip job=reason,reason` pairs as a Map of job → reasons. */
export function parseAllow(argv) {
  const allow = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] !== "--allow-skip") throw new Error(`unknown argument ${argv[i]}`);
    const m = /^([A-Za-z0-9_-]+)=(.+)$/.exec(argv[i + 1] ?? "");
    if (!m) throw new Error("--allow-skip needs <job>=<reason>[,<reason>]");
    const reasons = m[2].split(",");
    for (const reason of reasons) if (reason !== "draft" && !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+!?=.*$/.test(reason)) throw new Error(`unknown skip reason ${reason}`);
    allow.set(m[1], reasons);
    i += 1;
  }
  return allow;
}

function holds(reason, { needs, draft }) {
  if (reason === "draft") return draft;
  const [, job, out, not, value] = /^([^.]+)\.([^=!]+)(!?)=(.*)$/.exec(reason);
  if (needs[job]?.result !== "success") return false;
  const got = String(needs[job]?.outputs?.[out] ?? "");
  return not ? got !== value : got === value;
}

/** { ok, lines } for the needs of one gate. */
export function judge({ needsJson, draft, allow }) {
  let needs;
  try {
    needs = JSON.parse(needsJson);
  } catch {
    return { ok: false, lines: ["NEEDS is not JSON: the gate cannot see its jobs."] };
  }
  if (!needs || typeof needs !== "object" || Object.keys(needs).length === 0) return { ok: false, lines: ["NEEDS is empty: the gate needs every job of its workflow."] };
  const lines = [];
  let ok = true;
  for (const job of allow.keys()) {
    if (!(job in needs)) {
      ok = false;
      lines.push(`FAIL ${job}: on the allow-list but not needed by the gate`);
    }
  }
  for (const [job, { result } = {}] of Object.entries(needs)) {
    if (result === "success") {
      lines.push(`ok   ${job}: success`);
      continue;
    }
    if (result === "skipped") {
      const reason = (allow.get(job) ?? []).find((r) => holds(r, { needs, draft }));
      if (reason) {
        lines.push(`ok   ${job}: skipped (${reason})`);
        continue;
      }
    }
    ok = false;
    lines.push(`FAIL ${job}: ${result ?? "no result"}${result === "skipped" ? ", and no allowed reason holds" : ""}`);
  }
  return { ok, lines };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  let verdict;
  try {
    verdict = judge({ needsJson: process.env.NEEDS ?? "", draft: process.env.DRAFT === "true", allow: parseAllow(process.argv.slice(2)) });
  } catch (error) {
    verdict = { ok: false, lines: [`The gate could not run: ${error.message}`] };
  }
  console.log(verdict.lines.join("\n"));
  console.log(verdict.ok ? "Required gate: pass" : "Required gate: fail");
  process.exitCode = verdict.ok ? 0 : 1;
}

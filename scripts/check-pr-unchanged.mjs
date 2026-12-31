#!/usr/bin/env node
/**
 * Merge check's last word: the pull request still says what this run read.
 *
 * A title, description or label change starts a new Merge check, which cancels the one under way
 * (`cancel-in-progress`). GitHub takes 16 to 18 seconds to do that (context#1883 and context#1884, 2026-12-25), and a
 * run that finished green in that time let auto-merge through on words or labels nobody had checked. So the run notes
 * the live title, description and labels before anything reads them, and its last step reads them again. If they
 * changed, this run fails: its result is about the pull request as it was. The change's own run decides instead.
 *
 * What is left is the time between that last read and GitHub closing the job: usually one to three seconds, nine in
 * one run, and possibly longer when the lockfile changes, because setup-node saves its cache then. A change that
 * lands there came after everything this run was asked to check had passed.
 *
 * Label names are compared as a set, so their order never matters. A pull request that can't be read fails the check:
 * an unread change is not "no change". A failed read is tried twice more first, so one bad answer from GitHub costs no
 * run. On `merge_group` there is no pull request to compare, so it does nothing.
 *
 *   node scripts/check-pr-unchanged.mjs --note <file>     # before the guards
 *   node scripts/check-pr-unchanged.mjs --compare <file>  # the job's last step
 *   node scripts/check-pr-unchanged.mjs --self-test
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { jobBlock } from "./lib/workflow-jobs.mjs";

const hash = (text) => createHash("sha256").update(text).digest("hex");

/** What a run's result is about, as three hashes: the words themselves are never written or printed. */
export function noteOf(pull) {
  if (typeof pull?.title !== "string" || !Array.isArray(pull.labels)) throw new Error("the pull request could not be read");
  const labels = [...new Set(pull.labels.map((label) => String(label?.name ?? "")))].sort();
  return { title: hash(pull.title), description: hash(String(pull.body ?? "")), labels: hash(JSON.stringify(labels)) };
}

/** Which parts differ, in words. */
export function changed(before, after) {
  return ["title", "description", "labels"].filter((part) => typeof before?.[part] !== "string" || before[part] !== after[part]);
}

export const REFUSAL = (parts) =>
  `The pull request's ${parts.join(" and ")} changed while this run was going, so this result is about how it was before. The change started a Merge check of its own, and that one decides. If none is running, re-run this one.`;

/** How long before each new try, in milliseconds. */
const WAITS = [2_000, 5_000];
const rest = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function live(env, run = execFileSync, wait = rest) {
  const pr = String(env.PR_NUMBER ?? "");
  if (!/^[1-9]\d*$/.test(pr) || !/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY ?? "")) throw new Error("no pull request to read");
  for (let failed = 0; ; failed += 1) {
    try {
      return JSON.parse(run("gh", ["api", `repos/${env.GITHUB_REPOSITORY}/pulls/${pr}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 }));
    } catch (error) {
      if (failed === WAITS.length) throw error;
      wait(WAITS[failed]);
    }
  }
}

/** Runs one of the two steps. Returns the words to print; throws to fail the check. */
export function step(mode, file, env, { run, wait, read = readFileSync, write = writeFileSync } = {}) {
  if (env.EVENT_NAME === "merge_group") return "A merge group has no title, description or labels of its own.";
  const now = noteOf(live(env, run, wait));
  if (mode === "--note") {
    write(file, JSON.stringify(now));
    return "Noted the title, description and labels this run is about.";
  }
  const parts = changed(JSON.parse(read(file, "utf8")), now);
  if (parts.length > 0) throw new Error(REFUSAL(parts));
  return "The title, description and labels are the ones this run read.";
}

function selfTest() {
  const pull = { title: "T", body: "Follows: none", labels: [{ name: "a" }, { name: "b" }] };
  const env = { EVENT_NAME: "pull_request", PR_NUMBER: "7", GITHUB_REPOSITORY: "o/r" };
  /** A run whose pull request is `after` by the time it ends. */
  const ends = (after, over = {}) => {
    let kept = "";
    const io = (value) => ({ run: () => (value === null ? "null" : JSON.stringify(value)), write: (_file, text) => (kept = text), read: () => kept });
    step("--note", "f", { ...env, ...over }, io(pull));
    try {
      return step("--compare", "f", { ...env, ...over }, io(after));
    } catch (error) {
      return error.message;
    }
  };
  const throws = (fn) => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };
  /** How a last read ends when its first `times` tries fail, and how many tries it took. */
  const flaky = (times, after = pull) => {
    let tries = 0;
    const run = () => {
      tries += 1;
      if (tries <= times) throw new Error("HTTP 502");
      return JSON.stringify(after);
    };
    try {
      return [step("--compare", "f", env, { run, wait: () => {}, read: () => JSON.stringify(noteOf(pull)) }), tries];
    } catch (error) {
      return [error.message, tries];
    }
  };
  const ok = "The title, description and labels are the ones this run read.";
  const workflow = readFileSync(new URL("../.github/workflows/merge-check.yml", import.meta.url), "utf8");
  const steps = `${jobBlock(workflow, "merge-check")}\n`.replace(/\n+(?: *#.*\n)*$/, "").split(/\n(?= {6}- )/).slice(1);
  const at = (words) => steps.findIndex((text) => text.includes(words));
  const cases = [
    ["nothing changed", ends(pull) === ok],
    ["labels in another order", ends({ ...pull, labels: [{ name: "b" }, { name: "a" }] }) === ok],
    ["an edited title", ends({ ...pull, title: "U" }).includes("title changed")],
    ["an edited description", ends({ ...pull, body: "" }).includes("description changed")],
    ["a hold label added", ends({ ...pull, labels: [...pull.labels, { name: "hold" }] }).includes("labels changed")],
    ["a label taken off", ends({ ...pull, labels: [{ name: "a" }] }).includes("labels changed")],
    ["two at once", ends({ ...pull, title: "U", labels: [] }).includes("title and labels changed")],
    ["an unreadable pull request fails", ends(null).includes("could not be read")],
    ["two failed reads, then a good one", flaky(2).join() === [ok, 3].join()],
    ["a change is still seen after a failed read", flaky(1, { ...pull, title: "U" })[0].includes("title changed")],
    ["three failed reads fail", flaky(3).join() === ["HTTP 502", 3].join()],
    ["no words of the pull request are said", !ends({ ...pull, title: "SECRET" }).includes("SECRET")],
    ["a merge group passes", step("--compare", "f", { EVENT_NAME: "merge_group" }).startsWith("A merge group")],
    ["an empty note fails", throws(() => step("--compare", "f", env, { run: () => JSON.stringify(pull), read: () => "{}" }))],
    ["no number fails", throws(() => step("--note", "f", { ...env, PR_NUMBER: "" }, { run: () => JSON.stringify(pull), write: () => {} }))],
    ["merge-check.yml notes before any guard reads", at("--note") !== -1 && at("--note") < at("run: node scripts/check-hold-label.mjs") && at("--note") < at("--only words")],
    ["merge-check.yml compares in its last step, always there", at("--compare") === steps.length - 1 && !/\n {8}if:|continue-on-error/.test(steps.at(-1))],
  ];
  for (const [name, good] of cases) console.log(`${good ? "ok" : "not ok"} - ${name}`);
  if (cases.some(([, good]) => !good)) process.exit(1);
  console.log("self-test: all cases behave as stated.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [mode, file] = process.argv.slice(2);
  if (mode === "--self-test") selfTest();
  else if ((mode !== "--note" && mode !== "--compare") || !file) {
    console.error("usage: check-pr-unchanged.mjs --note|--compare <file>");
    process.exitCode = 2;
  } else {
    try {
      console.log(step(mode, file, process.env));
    } catch (error) {
      console.error(`::error::${error.message}`);
      process.exitCode = 1;
    }
  }
}

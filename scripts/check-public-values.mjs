#!/usr/bin/env node
/**
 * A RATCHET ON VALUES THAT MUST NEVER BE PUBLIC (docs/tex-departure.md).
 *
 * This repository is public, and a fresh public copy of it is planned from one clean commit. The scanner
 * (`scripts/lib/publicValues.mjs`) counts, per rule, what it finds in every tracked file that stays public (the
 * paths that leave with Tex are not counted): private keys and provider-shaped tokens, internal hostnames, account
 * ids, and fixture emails and phone numbers that look real. The counts are held in `scripts/public-values.json` and
 * only go down: a change that adds one fails here, naming the rule and where the new value is (file and line), and
 * never any part of the value: no prefix, no suffix, no length.
 *
 *   node scripts/check-public-values.mjs              check against the held counts
 *   node scripts/check-public-values.mjs --update     write the counts down (refused if any would rise)
 *
 * **Run `--update` in the change that lowers a count.** A held number above the truth is slack, and slack is where
 * the next real value lands without this check making a sound: it compares `found <= held`, so while a sweep's
 * removals sit unheld, that many new values pass. Measured on 2026-12-03: the email rule held 349 against 311 found,
 * and a real address had just sat in a public file for eleven hours and merged green. The check already notices
 * ("N rule(s) went down") and says only that; making it refuse is a decision for the owner, so until then the
 * discipline is this line.
 *   node scripts/check-public-values.mjs --self-test  each rule fires on a planted value and spares its fakes
 *   node scripts/check-public-values.mjs --text <file|-> [--text <file>...]
 *                                                     scan text that is not a file in the tree yet (a brief, a draft
 *                                                     PR body, a commit message); `-` reads stdin
 *   PR=<n> GITHUB_REPOSITORY=<owner/repo> node scripts/check-public-values.mjs --pr
 *                                                     scan a pull request's title, body and every commit message in it
 *                                                     (read with `gh api graphql` page by page until GitHub's
 *                                                     count is met, else it fails; a merge group names its pull request in
 *                                                     MERGE_GROUP_REF). Fast repository guards runs this; with no
 *                                                     pull request (precheck, before a push) it scans this branch's
 *                                                     commit messages since BASE_SHA or main, and TEX_PR_BODY.
 *
 * The files are a ratchet, but a pull request's title, body and commit messages, and any `--text`, must hold none:
 * they are public the moment they are pushed or posted and no later commit takes them back. Each finding names the
 * rule and where (`body line 3`, `commit 1a2b3c4 line 1`) and nothing of the value, and the run exits 1. A log is
 * public too (a fork's run is readable by anyone), so even a masked prefix would publish part of what it found.
 *
 * BRIEFS: a brief handed to a coding agent lives outside this repository, so CI never sees it, yet the agent copies
 * its words into code, commits and pull request bodies. Check every brief before launching the agent:
 *   node scripts/check-public-values.mjs --text brief.txt
 *
 * Most of what it counts today are fixtures that only look real (a test's fake private key header, a reserved
 * address at a provider's domain); the ratchet keeps the number from growing while those are replaced.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BINARY, MAX_BYTES, leaves, pullRequestParts, scanParts, scanText } from "./lib/publicValues.mjs";
import { mergeGroupPr } from "./merge-group.mjs";

const ROOT = join(import.meta.dirname, "..");

/** What the scanner finds in the files that stay public, by rule: `{ [rule]: [{ path, line, value }] }`. */
function findAll(root = ROOT) {
  // Tracked files and new ones not yet added, so a value in a file about to be committed is caught before it is.
  const list = (argv) => execFileSync("git", argv, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 }).split("\0").filter(Boolean);
  const files = [...new Set([...list(["ls-files", "-z"]), ...list(["ls-files", "-z", "--others", "--exclude-standard"])])];
  const byRule = {};
  for (const path of files) {
    if (leaves(path) || BINARY.test(path)) continue;
    let text;
    try {
      if (statSync(join(root, path)).size > MAX_BYTES) continue;
      text = readFileSync(join(root, path), "utf8");
    } catch {
      continue; // deleted in the working tree
    }
    if (text.includes("\u0000")) continue;
    for (const finding of scanText(text)) (byRule[finding.rule] ??= []).push({ path, line: finding.line, value: finding.value });
  }
  return byRule;
}

/** The files this branch changed from main, and those changed in the working tree: where a new value most likely is. */
function changedFiles(root = ROOT) {
  const run = (argv) => {
    try {
      return execFileSync("git", argv, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
    } catch {
      return [];
    }
  };
  const base = run(["merge-base", "HEAD", "origin/main"])[0];
  return new Set([...(base ? run(["diff", "--name-only", base]) : []), ...run(["diff", "--name-only", "HEAD"]), ...run(["ls-files", "--others", "--exclude-standard"])]);
}

/**
 * Every finding as a line that names the rule and the place, and nothing of the value. Not a prefix, a suffix or a
 * length: a run's log is public, and a few characters of an address or a key are already a leak.
 */
function reportLines(findings) {
  return findings.map((f) => `"${f.rule}" at ${f.where}`);
}

/** The findings, or that the texts are clean, as `{ code, out, err }` lines; `reportText` prints them. */
function textReport(findings, what) {
  if (findings.length === 0) return { code: 0, out: [`OK — no value that must never be public in ${what}.`], err: [] };
  return {
    code: 1,
    out: [],
    err: [
      ...reportLines(findings).map((line) => `::error::check-public-values: ${line}`),
      `${findings.length} value(s) that must never be public in ${what}. Use an obviously fake value (example.test, a 555 number), or leave it out.`,
    ],
  };
}

function emit({ code, out, err }) {
  for (const line of out) console.log(line);
  for (const line of err) console.error(line);
  return code;
}

/** Findings in named texts (`{ name, text }`): what `--text` scans. */
function scanTextInputs(inputs) {
  return scanParts(inputs.map(({ name, text }) => ({ where: name, text })));
}

/** `--text <file|->`, repeatable: every file (or stdin) scanned, by its name. */
function textMode(argv) {
  const names = argv.flatMap((arg, i) => (arg === "--text" ? [argv[i + 1]] : []));
  if (names.length === 0 || names.some((name) => typeof name !== "string" || name === "" || (name.startsWith("--") && name !== "-"))) {
    console.error("usage: node scripts/check-public-values.mjs --text <file|-> [--text <file>...]");
    return 2;
  }
  const inputs = names.map((name) => ({ name: name === "-" ? "stdin" : name, text: readFileSync(name === "-" ? 0 : name, "utf8") }));
  return emit(textReport(scanTextInputs(inputs), names.length === 1 ? (names[0] === "-" ? "stdin" : names[0]) : `${names.length} texts`));
}

/**
 * `--pr` with no pull request, as precheck runs it before a push: this branch's own commit messages (from `BASE_SHA`,
 * else the merge-base with origin/main) and `TEX_PR_BODY` when it is set.
 */
function localMode() {
  const git = (argv) => execFileSync("git", argv, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 26 });
  let base = process.env.BASE_SHA || "";
  try {
    if (!base) base = git(["merge-base", "HEAD", "origin/main"]).trim();
  } catch {
    base = "";
  }
  let commits = [];
  if (/^[0-9a-f]{7,40}$/.test(base)) {
    try {
      commits = git(["log", "--format=%H%x00%B%x1e", `${base}..HEAD`])
        .split("\x1e")
        .map((record) => record.replace(/^\n+/, ""))
        .filter(Boolean)
        .map((record) => {
          const [oid, message = ""] = record.split("\0");
          return { oid, messageHeadline: message.trim() };
        });
    } catch {
      commits = [];
    }
  }
  const parts = pullRequestParts({ body: process.env.TEX_PR_BODY ?? "", commits }).filter((part) => part.where !== "title");
  return emit(textReport(scanParts(parts), `this branch's ${commits.length} commit message(s)${process.env.TEX_PR_BODY ? " and TEX_PR_BODY" : ""}`));
}

// One page of a pull request's commits, with the count GitHub holds for it. `gh pr view --json commits` stops at a cap
// and says nothing when it does, so the read pages through this connection itself and checks the count.
const PR_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      title
      body
      commits(first: 100, after: $after) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { commit { oid messageHeadline messageBody } }
      }
    }
  }
}`;
const MAX_PAGES = 200;

/** A read that is known to be incomplete. Its message is ours; any other error's (a parse error quotes its input) is not printed. */
class ReadGap extends Error {}

/** `gh api graphql` for one page: the parsed response. Tests hand `readPullRequest` a stub in its place. */
function ghPage({ owner, name, number, after }) {
  const argv = ["api", "graphql", "-f", `query=${PR_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${number}`];
  if (after) argv.push("-f", `after=${after}`);
  return JSON.parse(execFileSync("gh", argv, { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] }));
}

/**
 * A pull request's title, body and every commit (`{ oid, messageHeadline, messageBody }`), read page by page. Throws
 * unless what it read is provably all of it: one title and body, and as many distinct commits as `totalCount`.
 */
function readPullRequest({ repo, number }, page = ghPage) {
  const [owner, name, ...rest] = String(repo ?? "").split("/");
  if (!owner || !name || rest.length > 0) throw new ReadGap("GITHUB_REPOSITORY must be owner/repo");
  const commits = [];
  const seen = new Set();
  let title;
  let body;
  let total;
  let after = null;
  for (let pages = 0; ; pages++) {
    if (pages >= MAX_PAGES) throw new ReadGap(`more than ${MAX_PAGES} pages of commits`);
    const pr = page({ owner, name, number: Number(number), after })?.data?.repository?.pullRequest;
    const connection = pr?.commits;
    if (!pr || !connection || !Array.isArray(connection.nodes) || typeof connection.totalCount !== "number") throw new ReadGap("no pull request in the response");
    if (pages === 0) {
      title = pr.title ?? "";
      body = pr.body ?? "";
      total = connection.totalCount;
    } else if (connection.totalCount !== total) {
      throw new ReadGap("the commit count changed while it was read");
    }
    for (const node of connection.nodes) {
      const commit = node?.commit;
      if (!commit || typeof commit.oid !== "string" || seen.has(commit.oid)) throw new ReadGap("a commit in the response is missing or repeated");
      seen.add(commit.oid);
      commits.push({ oid: commit.oid, messageHeadline: commit.messageHeadline ?? "", messageBody: commit.messageBody ?? "" });
    }
    const info = connection.pageInfo ?? {};
    if (!info.hasNextPage) break;
    if (typeof info.endCursor !== "string" || info.endCursor === "" || info.endCursor === after || connection.nodes.length === 0) throw new ReadGap("a next page with no way to reach it");
    after = info.endCursor;
  }
  if (commits.length !== total) throw new ReadGap(`read ${commits.length} of ${total} commits`);
  return { title, body, commits };
}

/** `--pr`: the pull request's title, body and every commit message, read live; with none, this branch's own (`localMode`). */
function prMode(page = ghPage) {
  const pr = process.env.PR || process.env.PR_NUMBER || mergeGroupPr(process.env.MERGE_GROUP_REF);
  if (!pr) {
    if (process.env.MERGE_GROUP_REF) {
      console.error(`::error::check-public-values: "${process.env.MERGE_GROUP_REF}" names no pull request, so its words cannot be read.`);
      return 1;
    }
    return localMode();
  }
  if (!/^\d+$/.test(pr)) {
    console.error("::error::check-public-values: PR must be a pull request number.");
    return 1;
  }
  let read;
  try {
    read = readPullRequest({ repo: process.env.GITHUB_REPOSITORY, number: pr }, page);
  } catch (error) {
    // Only a reason of ours (a count, a shape) is named, never text from the response.
    const why = error instanceof ReadGap ? error.message : "the read failed";
    console.error(`::error::check-public-values: pull request #${pr}'s title, body and every commit could not be read (${why}), so they are not known to be clean.`);
    return 1;
  }
  return emit(textReport(scanParts(pullRequestParts(read)), `pull request #${pr}'s title, body and ${read.commits.length} commit message(s)`));
}

/**
 * The file ratchet: check `root`'s files against the counts held in its `scripts/public-values.json`, or with
 * `update` write them down (refused if any would rise). Returns `{ code, out, err }`; a finding names the rule and
 * `path:line`, never the value.
 */
function ratchet({ root = ROOT, update = false } = {}) {
  const heldPath = join(root, "scripts/public-values.json");
  const found = findAll(root);
  const counts = Object.fromEntries(Object.entries(found).map(([rule, list]) => [rule, list.length]).sort());
  let held = {};
  try {
    held = JSON.parse(readFileSync(heldPath, "utf8")).counts ?? {};
  } catch {
    held = {};
  }
  const risen = Object.entries(counts).filter(([rule, count]) => count > (held[rule] ?? 0));
  const out = [];
  const err = [];
  const where = (rule) => {
    const changed = changedFiles(root);
    const hits = [...found[rule]].sort((a, b) => Number(changed.has(b.path)) - Number(changed.has(a.path)));
    const lines = hits.slice(0, 12).map((hit) => `  "${rule}" at ${hit.path}:${hit.line}`);
    if (hits.length > 12) lines.push(`  … and ${hits.length - 12} more`);
    return lines;
  };
  if (update) {
    if (risen.length > 0 && Object.keys(held).length > 0) {
      for (const [rule, count] of risen) err.push(`refused: "${rule}" would rise from ${held[rule] ?? 0} to ${count}`, ...where(rule));
      return { code: 1, out, err };
    }
    writeFileSync(heldPath, `${JSON.stringify({ note: "Counts only go down: scripts/check-public-values.mjs.", counts }, null, 2)}\n`);
    out.push(`Wrote ${Object.keys(counts).length} rules to scripts/public-values.json.`);
    return { code: 0, out, err };
  }
  if (risen.length > 0) {
    for (const [rule, count] of risen) {
      err.push(`"${rule}": ${count} found, ${held[rule] ?? 0} held. Use an obviously fake value (example.test, a 555 number, a planted fake), or read the real one from config.`, ...where(rule));
    }
    return { code: 1, out, err };
  }
  const fallen = Object.entries(held).filter(([rule, count]) => (counts[rule] ?? 0) < count);
  const tail = fallen.length > 0 ? ` ${fallen.length} rule(s) went down: run with --update to hold the lower counts.` : "";
  out.push(`OK — no rule's count rose (${Object.values(counts).reduce((a, b) => a + b, 0)} values across ${Object.keys(counts).length} rules).${tail}`);
  return { code: 0, out, err };
}

/** Run `fn` with console output captured: `{ result, text }`, both streams in order. */
function captured(fn) {
  const lines = [];
  const { log, error } = console;
  console.log = (...args) => lines.push(args.join(" "));
  console.error = (...args) => lines.push(args.join(" "));
  try {
    return { result: fn(), text: lines.join("\n") };
  } finally {
    console.log = log;
    console.error = error;
  }
}

function selfTest() {
  // Planted values are built here, never written whole, so this file holds none of them.
  const join2 = (...parts) => parts.join("");
  const cases = [
    ["secret: private key", join2("-----BEGIN ", "PRIVATE KEY-----"), true],
    ["secret: GitHub token", join2("ghp_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"), true],
    ["secret: AWS access key", join2("AKIA", "Q7RT2LMN4XZB8WYD"), true],
    ["secret: AWS access key", join2("AKIA", "EXAMPLEEXAMPLE01"), false],
    ["hostname: Workers subdomain", join2("context-mcp.acme", "corp.workers.dev"), true],
    ["hostname: Workers subdomain", join2("context-mcp-pr4.fake-sub", ".workers.dev"), false],
    ["hostname: Convex deployment", join2("brave-otter-123", ".convex", ".cloud"), true],
    ["account id: 32-hex id next to the word account", join2("account_id = ", "9f8e7d6c5b4a3928", "1706f5e4d3c2b1a0"), true],
    ["account id: 32-hex id next to the word account", join2("account_id = ", "0123456789abcdef", "0123456789abcdef"), false],
    ["account id: 32-hex id next to the word account", join2("account_id = ", "0".repeat(32)), false],
    // A payment receipt identifies the account that paid, so it is an account id here. All-one-digit receipts are the fake.
    ["account id: payment receipt number", join2("receipt from Anthropic ", "#3104-", "9926-5518"), true],
    ["account id: payment receipt number", "receipt from Anthropic #0000-0000-0000", false],
    ["account id: payment receipt number", "see PR #2187 and 0297-4015 separately", false],
    ["account id: payment receipt number", "trace #1234-5678-9012-3456", false],
    ["fixture: email outside the reserved domains", join2("someone", "@realcorp.com"), true],
    ["fixture: email outside the reserved domains", join2("pubsub-push", "@acme-123.iam.gserviceaccount.com"), true],
    ["fixture: email outside the reserved domains", join2("push-sa", "@example-project.iam.gserviceaccount.com"), false],
    ["fixture: email outside the reserved domains", join2("bob", "@example-corp.com"), true],
    ["fixture: email outside the reserved domains", join2("gmail-api-push", "@system.gserviceaccount.com"), false],
    ["fixture: email outside the reserved domains", join2("shop-review", "@realcorp.com"), false],
    ["fixture: email outside the reserved domains", join2("shop-reviewer", "@realcorp.com"), true],
    ["fixture: email outside the reserved domains", join2("ada", "@example.test"), false],
    ["fixture: phone number outside the 555 exchange", join2("+1415", "7918000"), true],
    ["fixture: phone number outside the 555 exchange", join2("+1202", "5550143"), false],
    // Formatted NANP numbers are real numbers in every punctuated form, and each is flagged. Built from pieces: this
    // file must not hold a whole one.
    ["fixture: phone number outside the 555 exchange", join2("(212) ", "487-3391"), true],
    ["fixture: phone number outside the 555 exchange", join2("212-", "487-3391"), true],
    ["fixture: phone number outside the 555 exchange", join2("212.", "487.3391"), true],
    ["fixture: phone number outside the 555 exchange", join2("+1 212 ", "487 3391"), true],
    ["fixture: phone number outside the 555 exchange", join2("+1 (212) ", "487-3391"), true],
    // The 555 fakes in the same forms pass, as the compact 555 fakes do.
    ["fixture: phone number outside the 555 exchange", "(212) 555-0142", false],
    ["fixture: phone number outside the 555 exchange", "212-555-0199", false],
    ["fixture: phone number outside the 555 exchange", "+1 555 010 0123", false],
    // Dates, versions, IP addresses, long digit runs, SSN-shaped and 32-hex values are not phone numbers.
    ["fixture: phone number outside the 555 exchange", "2026-11-30", false],
    ["fixture: phone number outside the 555 exchange", "v1.212.4873", false],
    ["fixture: phone number outside the 555 exchange", "10.0.0.1", false],
    ["fixture: phone number outside the 555 exchange", "id 2124873391552", false],
    ["fixture: phone number outside the 555 exchange", "id 4212-487-339155", false],
    ["fixture: phone number outside the 555 exchange", "123-45-6789", false],
    ["fixture: phone number outside the 555 exchange", "9f8e7d6c5b4a39281706f5e4d3c2b1a0", false],
  ];
  const failed = cases.filter(([rule, text, fires]) => scanText(text).some((finding) => finding.rule === rule) !== fires);
  for (const [rule, , fires] of failed) console.error(`self-test: "${rule}" ${fires ? "did not fire" : "fired on a fake"}`);

  // A pull request's words and a --text input: a real-looking personal address fires and says where; reserved ones
  // and the addresses a provider documents for everyone do not.
  const personal = join2("rowan.vale", "@gmail.com");
  const work = join2("rowan", "@realcorp.com");
  const fakes = [join2("rowan", "@example.com"), join2("ada", "@example.test"), join2("x", "@nowhere.invalid"), join2("noreply", "@anthropic.com"), join2("40449263+someone", "@users.noreply.github.com")].join(" and ");
  const EMAIL = "fixture: email outside the reserved domains";
  const at = (findings, where) => findings.some((f) => f.rule === EMAIL && f.where === where);
  const checks = [
    ["a personal address in a PR body fires, at its line", at(scanParts(pullRequestParts({ title: "Fix it", body: `Intro\nThanks ${personal}` })), "body line 2")],
    ["a personal address in a PR title fires", at(scanParts(pullRequestParts({ title: `Ask ${personal}`, body: "" })), "title line 1")],
    ["a work address in a commit message fires, naming the commit", at(scanParts(pullRequestParts({ commits: [{ oid: "1a2b3c4d5e", messageHeadline: "Fix", messageBody: `Reported by ${work}` }] })), "commit 1a2b3c4 line 3")],
    ["reserved and documented addresses in a PR body, title and commit do not fire", scanParts(pullRequestParts({ title: fakes, body: fakes, commits: [{ oid: "f", messageHeadline: fakes, messageBody: `Co-Authored-By: Claude <${join2("noreply", "@anthropic.com")}>` }] })).length === 0],
    ["a --text input fires, naming the input", at(scanTextInputs([{ name: "brief.txt", text: `Brief\nEmail ${personal} the draft` }]), "brief.txt line 2")],
    ["a --text input with only fakes passes", scanTextInputs([{ name: "brief.txt", text: fakes }]).length === 0],
  ];

  // NOTHING OF A VALUE IN ANY OUTPUT. One planted value per rule class, each with the parts that would identify it.
  // Every three-character piece of those parts must be absent from what each mode prints, while the rule and the
  // place are there.
  const planted = [
    { rule: EMAIL, value: join2("qzvjorbek.wexl", "@gmail.com"), parts: ["qzvjorbekwexl", "qzvjorbek.wexl"] },
    { rule: EMAIL, value: join2("kxwqupt", "@zylphqa.com"), parts: ["kxwqupt", "zylphqa"] },
    { rule: "fixture: phone number outside the 555 exchange", value: join2("+1415", "7918263"), parts: ["4157918263"] },
    { rule: "secret: GitHub token", value: join2("ghp_", "Zq8Xw2Vy7Ut4Sr6Pq1On3Ml5Kj9Ih0Gf2Ed"), parts: ["Zq8Xw2Vy7Ut4Sr6Pq1On3Ml5Kj9Ih0Gf2Ed"] },
    { rule: "hostname: Workers subdomain", value: join2("zqoxva-api.qlymarch", ".workers.dev"), parts: ["zqoxva", "qlymarch"] },
    { rule: "account id: 32-hex id next to the word account", value: join2("7c1e9a2f4b6d8e0a", "3c5f7b9d1e2a4c6f"), prefix: "account_id = ", parts: [] },
  ];
  for (const p of planted) if (p.parts.length === 0) p.parts.push(p.value); // the whole id is what identifies it
  const plantedLines = planted.map((p) => `${p.prefix ?? "see "}${p.value}`);
  const trigrams = (part) => Array.from({ length: Math.max(0, part.length - 2) }, (_, i) => part.slice(i, i + 3));
  const leak = (text) => planted.flatMap((p) => p.parts.flatMap(trigrams)).find((piece) => text.toLowerCase().includes(piece.toLowerCase()));
  const names = (text, where) => planted.every((p) => text.includes(`"${p.rule}" at ${where(planted.indexOf(p))}`));
  // `noise` is a path the output names on purpose, such as the random temp folder: its own characters are not a leak.
  const quiet = (label, { result, text }, where, noise = "") => [
    [`${label}: exits 1`, result === 1 || result?.code === 1],
    [`${label}: names each rule and its place`, names(text, where)],
    [`${label}: prints no three characters of any planted value`, leak(noise ? text.split(noise).join("") : text) === undefined],
  ];
  // The canary: the old masked line would have been caught.
  checks.push(["the leak check catches a masked prefix", leak(`${planted[0].value.slice(0, 6)}… (24 chars)`) !== undefined]);

  // PR body and title.
  const body = ["Intro", ...plantedLines].join("\n");
  checks.push(...quiet("--pr body", captured(() => emit(textReport(scanParts(pullRequestParts({ title: "Fix", body })), "the body"))), (i) => `body line ${i + 2}`));
  // A commit message.
  const commit = { oid: "fedcbafedc", messageHeadline: "Fix", messageBody: plantedLines.join("\n") };
  checks.push(...quiet("--pr commit", captured(() => emit(textReport(scanParts(pullRequestParts({ commits: [commit] })), "a commit"))), (i) => `commit fedcbaf line ${i + 3}`));
  // --text, through the real mode on a file.
  const dir = mkdtempSync(join(tmpdir(), "pv-self-test-"));
  try {
    const brief = join(dir, "brief.txt");
    writeFileSync(brief, ["Brief", ...plantedLines].join("\n"));
    checks.push(...quiet("--text", captured(() => textMode(["--text", brief])), (i) => `${brief} line ${i + 2}`, dir));
    // The file ratchet, check and --update, on a throwaway repository with one tracked file holding them all.
    const repo = join(dir, "repo");
    const git = (...argv) => execFileSync("git", ["-c", "user.name=self-test", "-c", "user.email=self-test@example.test", ...argv], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["init", "-q", repo], { stdio: "ignore" });
    execFileSync("mkdir", ["-p", join(repo, "scripts")]);
    writeFileSync(join(repo, "planted.md"), ["# Notes", ...plantedLines].join("\n"));
    writeFileSync(join(repo, "scripts/public-values.json"), `${JSON.stringify({ counts: { "secret: private key": 1 } })}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "plant");
    const fileAt = (i) => `planted.md:${i + 2}`;
    checks.push(...quiet("file ratchet", captured(() => emit(ratchet({ root: repo }))), fileAt));
    checks.push(...quiet("file ratchet --update", captured(() => emit(ratchet({ root: repo, update: true }))), fileAt));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // EVERY COMMIT, HOWEVER MANY. A stub answers like GitHub's GraphQL, 100 commits a page; a value only in commit 230
  // of 250 is found, and a read that cannot show it got every commit fails closed.
  const stub = (total, { plantAt = -1, served = total, cursorless = false, shift = false } = {}) => {
    const calls = [];
    const page = ({ after }) => {
      calls.push(after);
      const start = after === null ? 0 : Number(after.slice(1));
      const end = Math.min(start + 100, served);
      const nodes = [];
      for (let i = start; i < end; i++) nodes.push({ commit: { oid: `${i.toString(16).padStart(7, "0")}${"a".repeat(33)}`, messageHeadline: `Commit ${i}`, messageBody: i === plantAt ? `Reported by ${work}` : "" } });
      const hasNextPage = end < served;
      return { data: { repository: { pullRequest: { title: "T", body: "B", commits: { totalCount: shift && after !== null ? total + 1 : total, pageInfo: { hasNextPage, endCursor: hasNextPage && !cursorless ? `c${end}` : null }, nodes } } } } };
    };
    return { page, calls };
  };
  const big = stub(250, { plantAt: 230 });
  let read = { commits: [] };
  try {
    read = readPullRequest({ repo: "acme/widgets", number: "7" }, big.page);
  } catch {
    // counted as a failure below
  }
  checks.push(["a 250-commit pull request is read in three pages", read.commits.length === 250 && big.calls.length === 3]);
  checks.push(["a value only in commit 230 of 250 is found", at(scanParts(pullRequestParts(read)), `commit ${(230).toString(16).padStart(7, "0")} line 3`)]);
  const env = { ...process.env };
  try {
    Object.assign(process.env, { PR: "7", GITHUB_REPOSITORY: "acme/widgets" });
    delete process.env.MERGE_GROUP_REF;
    const ran = captured(() => prMode(stub(250, { plantAt: 230 }).page));
    checks.push(["--pr on 250 commits exits 1 naming commit 230", ran.result === 1 && ran.text.includes(`"${EMAIL}" at commit 00000e6 line 3`) && !ran.text.includes("rowan")]);
    const short = captured(() => prMode(stub(251, { served: 250 }).page));
    checks.push(["--pr fails closed when it read fewer commits than the count", short.result === 1 && short.text.includes("read 250 of 251 commits")]);
    checks.push(["--pr fails closed on a next page with no cursor", captured(() => prMode(stub(250, { cursorless: true }).page)).result === 1]);
    checks.push(["--pr fails closed when the count changes between pages", captured(() => prMode(stub(250, { shift: true }).page)).result === 1]);
    checks.push(["--pr fails closed on a response with no pull request", captured(() => prMode(() => ({ data: { repository: null } }))).result === 1]);
    const thrown = captured(() => prMode(() => JSON.parse(`body ${planted[0].value}`)));
    checks.push(["--pr fails closed when the read throws, and does not print the error's text", thrown.result === 1 && thrown.text.includes("the read failed") && leak(thrown.text) === undefined]);
    checks.push(["--pr on a clean 250-commit pull request passes", captured(() => prMode(stub(250).page)).result === 0]);
  } finally {
    for (const key of ["PR", "GITHUB_REPOSITORY"]) if (key in env) process.env[key] = env[key]; else delete process.env[key];
    if ("MERGE_GROUP_REF" in env) process.env.MERGE_GROUP_REF = env.MERGE_GROUP_REF;
  }

  for (const [name, ok] of checks) if (!ok) console.error(`self-test: ${name}: failed`);
  if (failed.length > 0 || checks.some(([, ok]) => !ok)) return 1;
  console.log(`Self-test passed (${cases.length + checks.length} checks).`);
  return 0;
}

function main() {
  if (process.argv.includes("--self-test")) return selfTest();
  if (process.argv.includes("--text")) return textMode(process.argv.slice(2));
  if (process.argv.includes("--pr")) return prMode();
  return emit(ratchet({ update: process.argv.includes("--update") }));
}

process.exitCode = main();

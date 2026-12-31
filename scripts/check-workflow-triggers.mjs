#!/usr/bin/env node
/**
 * Every workflow's `on:` block, checked against the two rules that decide
 * whether a pull request is examined at all — and whether an untrusted one can
 * reach production credentials.
 *
 * ── ONE CHECK BEFORE A MERGE (2026-12-24) ─────────────────────────────────
 *
 * A pull request waits for one check: `Merge check` in merge-check.yml. Every
 * other suite runs on main in full-checks.yml, and production deploys only a
 * commit that passed (docs/decisions/testing/ci-pipelines.md). Four rules keep
 * that true, all under the letter F or P:
 *
 *   P  only the workflows in ON_PULL_REQUEST may have a `pull_request` trigger,
 *      or the one check quietly becomes many again; and in the merge check only
 *      the last job, the required one, has an `if:` or a `needs:`: exactly
 *      `always()` and every other job, since GitHub counts a skipped required
 *      check as a pass (`mergeCheckProblem`).
 *   F  a workflow that only runs when called (`workflow_call`) and deploys
 *      nothing is called by full-checks.yml, or named in CALLED_BY_DEPLOYS. A
 *      suite nobody calls runs nowhere, and nothing says so.
 *   F  every suite full-checks.yml calls is in its last job's `needs:`, or that
 *      suite could fail and main still read as green.
 *
 * Before that, every test workflow said `pull_request: branches: [main]`, which
 * reads as "check pull requests" and means "check pull requests INTO main": a
 * stacked pull request ran no checks at all, and one was merged that way. Rule A
 * still refuses any filter on that trigger.
 *
 * ── AND THE HALF THAT MUST NOT BE "FIXED" THE SAME WAY ─────────────────────
 *
 * The deploy workflows are `push`-only by deliberate design, and each says so
 * in its own header: a deploy triggered by a pull request from a branch pushed
 * *here* would run unreviewed code with the account's credentials, against the
 * Worker that holds customers' storage keys and the one that reads their mail.
 *
 * **A branch, not a fork** — and the difference is the whole point, because the
 * intuition runs the other way. A fork's pull request inherits no secrets at
 * all; `ci.yml`'s header says so a few lines in and relies on it. A same-repo
 * branch is trusted by Actions: its run inherits repository secrets, and it may
 * name the `production` environment, which is then gated only by that
 * environment's own branch policy and reviewers — settings that live in GitHub
 * and not in this repository. So the actor this guard actually bounds is one of
 * ours, and saying "fork" made it sound like protection from outsiders while
 * describing the one case that cannot happen.
 *
 * That hazard is why this checker's more important assertion is the negative
 * one — no deploy workflow may grow a `pull_request` trigger — and it is the
 * reason this is a guard rather than a one-off edit. Moving
 * triggers around the test workflows is the kind of change whose obvious next
 * step ("make them all consistent") is a breach.
 *
 * ── WHY IT PARSES RATHER THAN GREPS ───────────────────────────────────────
 *
 * `grep -l pull_request .github/workflows/*.yml` matches all seven deploy
 * workflows, because each explains in prose why it has no such trigger. A
 * grep-shaped guard would read those comments as configuration and report the
 * opposite of the truth. So the `on:` block is parsed, and `problems.length ===
 * 0` must mean "the rules were evaluated and held", never "nothing matched".
 *
 * The first version of this paragraph claimed a shape the checker does not
 * understand is "a failure, never a pass", full stop. That was false in the one
 * place it most needed to be true, and it was false in the commit that
 * introduced the guard: rule A read `pull_request`'s `branches:` and nothing
 * else, so `branches-ignore`, `paths` and `paths-ignore` — three keys that
 * restrict a pull request exactly as effectively — were not shapes it refused
 * but shapes it did not look at.
 * `branches-ignore: ['**']` passed while running the workflow on no pull request
 * at all, which is strictly worse than the bug this file was written for. So the
 * claim is now bounded to what is enforced:
 *
 *   - Under `pull_request` and `push`, every key is understood or refused, and
 *     nesting is refused rather than flattened.
 *   - Under every other trigger, depth 3 and beyond is FLATTENED into the
 *     depth-2 object, not rejected — `workflow_dispatch.inputs.force_redeploy.
 *     description` in health-check.yml arrives as `config.description`. No rule
 *     reads those triggers' configuration, so nothing turns on it.
 *   - The deploy-command detector is a denylist and is not a shape check at
 *     all. See DEPLOY_COMMANDS.
 *
 * ── THE MERGE QUEUE ───────────────────────────────────────────────────────
 *
 * The merge queue tests a trial commit (`merge_group`) before it lets a pull
 * request into `main`, and asks for every required check there. Two rules
 * follow, both below: a workflow that grades pull requests must listen for
 * `merge_group` (rule M), or its required check never reports and the queue
 * waits forever; and a deploy workflow must not (rule B), because the trial
 * commit is not `main` and may be dropped.
 *
 * ── THE PREVIEW PUSH LANE (TWO NAMED ALLOWANCES) ──────────────────────────
 *
 * A preview of unreviewed branch code is the feature, not a leak, and since
 * P-24 (2026-11-30) it comes in two halves. `preview-build.yml` builds each
 * branch's own code with no secret at all, so it may run on `push` to any
 * branch but main, written exactly as `push: branches-ignore: [main]` with no
 * other push key. Rule C allows that one shape for that one name: any other
 * file with it fails C, and `preview-build.yml` with any other push filter
 * fails C too. packages/sandbox/src/trust.mjs holds that it names no secret.
 *
 * `deploy-preview.yml` is the deploy, and the one deploy workflow allowed a
 * `workflow_run` trigger, written exactly as `workflows: [Preview build]` and
 * `types: [completed]`, with no other trigger (rule B). The build it chains on
 * holds nothing, and a `workflow_run` run is main's copy of the file with main
 * checked out, so the keys meet only main's scripts. Its job still refuses a
 * build from another repository.
 *
 * What bounds a preview's keys is the `preview` GitHub environment. It holds no
 * production Convex key and no texting, SMS, mail or payment key, and
 * packages/sandbox/src/guards.mjs refuses to deploy a preview that holds one. A
 * same-repository pusher can still add a workflow of their own that names that
 * environment; only a branch policy on it closes that, and that is a GitHub
 * setting, not this file.
 *
 * The residual risk is the Cloudflare API token that the preview environment
 * holds. It can deploy any Worker in the gateway account, production's
 * included, because Cloudflare cannot scope a token to Workers that do not
 * exist yet. It is an open risk in docs/decisions/testing/preview-environments.md.
 *
 * `preview-cleanup.yml` is the other push workflow that is not a check. It
 * grades no pull request and runs no check of one: its push to main is how a
 * merge's preview is swept, because a merge closes its pull request and this is
 * the event that follows a merge. Rule D, which asks a push workflow to see
 * pull requests too, is excused for that one name, as EDIT_ONLY excuses
 * pr-description.yml.
 *
 * ── HOW THE TWO SETS ARE DERIVED ──────────────────────────────────────────
 *
 * Not from two hand-maintained lists, which would drift the day somebody adds a
 * workflow. A deploy workflow is one named `deploy-*.yml`, and the convention is
 * ASSERTED IN BOTH DIRECTIONS rather than assumed: a file that runs a deploy
 * command must carry the name (or the deploy set is missing a member), and a
 * file carrying the name must run one (or the name is an exemption in
 * disguise — rename a test workflow to `deploy-tests.yml` and it would
 * otherwise be excused from ever running on a pull request).
 *
 * "Both directions" is only as strong as the denylist under it, and that is
 * stated here rather than discovered later: the name→deploys direction is
 * exact, and the deploys→name direction is worth precisely what DEPLOY_COMMANDS
 * matches. What holds the convention up today is not the regex list, it is that
 * all seven deploys are correctly named right now — a fact this checker re-proves
 * on every run — and that a seventh has to be written by somebody.
 *
 * `health-check.yml` is in neither set and that is not an oversight: it can
 * redeploy production and it inherits secrets, and what keeps it safe is that
 * nothing about a branch triggers it — no `push`, no `pull_request`, only
 * `workflow_dispatch`. Rule D is written so that any workflow which acquires a
 * `push` trigger has to answer for a `pull_request` one too.
 *
 * ── WHERE IT RUNS ─────────────────────────────────────────────────────────
 *
 * In fast-guards.yml, whose steps `pnpm check` runs in the merge check, and
 * again in email-worker.yml on main. A pull request that broke merge-check.yml's
 * own trigger would run no merge check, and the required check would never
 * report, so it could not merge.
 *
 * Run `node scripts/check-workflow-triggers.mjs --self-test` to prove the rules
 * catch what they claim.
 */
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mergeCheckProblem } from "./lib/merge-check-jobs.mjs";
import { cases as selfTestCases } from "./check-workflow-triggers.cases.mjs";
import { fullCheckSuites } from "./lib/workflow-jobs.mjs";

/*
  Resolved from this file rather than the working directory: the relative form
  works because CI runs from the repo root, and dies with an ENOENT stack trace
  about `scandir` anywhere else — before any floor or self-test can report the
  useful thing. `check-workflow-yaml.mjs` had the same bug and the same fix.
*/
const DIR = fileURLToPath(new URL("../.github/workflows", import.meta.url));

/**
 * Commands that put this repository's credentials to work somewhere real.
 *
 * Matched against non-comment lines only — every deploy workflow's header
 * discusses deploying, and a detector that read prose is the grep this file
 * exists to avoid.
 *
 * THIS IS A DENYLIST, and no amount of adding to it becomes an allowlist. Every
 * one of these deploys and is matched by nothing here:
 *
 *   uses: cloudflare/wrangler-action@v3   (with `command: deploy` on a later line)
 *   npm publish
 *   npx vercel --prod
 *   aws s3 sync ...
 *   fastlane deliver
 *   wrangler \                            (a line continuation, then `deploy`)
 *   CMD=deploy; wrangler $CMD
 *
 * Do not try to close that list; the next shape is always one substitution away,
 * and a checker that pretends otherwise is the "guard nobody has checked" this
 * repository keeps meeting. The real bound is stated instead, and it is a fact
 * about today rather than a property of the code: all seven deploy workflows are
 * correctly named `deploy-*.yml`, so every one of them is classified by NAME
 * before any command is read, and rules B and C apply to them whatever they run.
 * What this list actually buys is the other direction — a NEW workflow that
 * deploys in one of these nine obvious ways cannot quietly avoid the name.
 */
const DEPLOY_COMMANDS = [
  // `--dry-run` bundles and uploads nothing: preview-build.yml builds that way, with no key to deploy with.
  /\bwrangler\s+(?:pages\s+)?deploy\b(?![^\n]*\s--dry-run(?=\s|$))/,
  /\bwrangler\s+versions\s+upload\b/,
  /\bconvex\s+deploy\b/,
  /\beas\s+(?:deploy|update)\b/,
  // `eas build` signs a binary with the account's distribution certificate and
  // `eas submit` hands it to a store. Both were unmatched until
  // deploy-mobile-native.yml was written, and the list above used
  // `eas build --auto-submit` as its example of the gap — accurate, and the
  // reason a workflow that submits to the App Store could have worn any name.
  /\beas\s+(?:build|submit)\b/,
  // `electron-builder` is the desktop app's `eas build`, and it is here for the
  // same reason: it signs a binary with the account's Developer ID certificate
  // and notarises it with Apple. Unmatched, `deploy-desktop.yml` would have been
  // a file wearing the deploy name while this checker said it deployed nothing —
  // which is the exemption-in-disguise the NAME rule exists to refuse.
  /\belectron-builder\b/,
  // `shopify app deploy` releases a Shopify app's configuration (compliance
  // webhooks, scopes, redirect URLs). deploy-shopify-app.yml did, until it was
  // removed with the archived Shopify connector work (2026-12-09); the pattern
  // stays so a workflow that runs it again cannot claim to deploy nothing.
  /\bshopify\s+app\s+deploy\b/,
  /\buses:\s*\S*deploy[^\s]*\.ya?ml/,
  // Dispatching one is deploying: deploy-production-start.yml (2026-11-02).
  /\bgh\s+workflow\s+run\s+deploy[\w-]*\.ya?ml\b/,
];

/** A base-branch filter this checker accepts as "every branch". */
const EVERY_BRANCH = "**";

/**
 * The four keys that narrow which pull requests a workflow runs on. Rule A read
 * only the first when this guard was written, and the other three restrict just
 * as effectively — see rule A.
 */
const PR_FILTER_KEYS = ["branches", "branches-ignore", "paths", "paths-ignore"];

/**
 * The default activity set. A `types:` filter missing any of these leaves a pull
 * request unchecked at the moments that matter: opened, pushed to, reopened.
 */
const REQUIRED_PR_TYPES = ["opened", "synchronize", "reopened"];

/**
 * The one workflow that may listen only for `edited`. It does not grade the
 * pull request; it checks the edited title and body for values that must
 * never be public (`.github/workflows/pr-description.yml`). Any other file
 * with that filter drops the three events a pull request is checked on.
 * The merge check grades the pull request and listens for `edited`,
 * `labeled` and `unlabeled` as well as the three, which rule A allows: it
 * only refuses a `types:` list that drops one of the three.
 */
const EDIT_ONLY = new Set(["pr-description.yml"]);

/**
 * The only workflows with a `pull_request` trigger: the one check a merge waits
 * for, the check of an edited title and body for values that must never be
 * public, and the signal that wakes the auto-merge sweep. The last two grade
 * nothing about the code.
 */
const MERGE_CHECK_FILE = "merge-check.yml";
const FULL_CHECKS_FILE = "full-checks.yml";
const ON_PULL_REQUEST = new Set([MERGE_CHECK_FILE, "pr-description.yml", "ready-signal.yml", "preview-cleanup.yml"]);
/** The pull request event's teardown lane: it grades nothing, so it needs no merge_group copy. */
const PR_TEARDOWN_ONLY = new Set(["preview-cleanup.yml"]);

/** Called by the deploys, not by the full checks: they build or publish what a deploy ships. */
const CALLED_BY_DEPLOYS = new Set([
  "build-mobile-ota.yml",
  "build-web.yml",
  "health-check.yml",
  "upload-server-source-map.yml",
  // All by deploy-desktop.yml, which only a person starts.
  "publish-desktop-tauri.yml",
  "sign-desktop-tauri.yml",
  "sign-desktop-tauri-preview.yml",
]);

/**
 * The one workflow that may run on `push` to every branch but main, and the
 * only shape it may take; and the one deploy that may chain on it with
 * `workflow_run`. See "THE PREVIEW PUSH LANE" in the header.
 */
const PREVIEW_FILE = "preview-build.yml";
const PREVIEW_PUSH_IGNORED = ["main"];
const PREVIEW_DEPLOY_FILE = "deploy-preview.yml";
const PREVIEW_BUILD_NAME = "Preview build";

/**
 * Workflows that run on `push` to main without a `pull_request` trigger, because
 * they grade no pull request. See "THE PREVIEW PUSH LANE" in the header.
 */
const PUSH_WITHOUT_PULL_REQUEST = new Set([
  "preview-cleanup.yml",
  // Builds a branch's preview with no secret; it grades nothing (see "THE PREVIEW PUSH LANE").
  "preview-build.yml",
  // Labels the pull request a merge came from with its "Follows:" line, for the follow-up fix rate; it checks no
  // change (Fast repository guards already required the line), and a label belongs on a merged pull request
  // (docs/decisions/observability/follow-up-rate.md).
  "pr-follows-label.yml",
  // Every suite, after merges, before a deploy (see "ONE CHECK BEFORE A MERGE").
  FULL_CHECKS_FILE,
  // The desktop builds, which block neither a merge nor a deploy; each runs when the desktop app changes.
  "desktop-meetings.yml",
  "desktop-tauri-package.yml",
  "desktop-tauri.yml",
  "desktop-verify.yml",
]);

/**
 * The two triggers whose configuration a rule below actually reads (A and C).
 * Nesting under these is refused rather than flattened — see `parseOnBlock`.
 */
const FILTERED_TRIGGERS = new Set(["pull_request", "push"]);

/**
 * Triggers whose value is a SEQUENCE, not a mapping.
 *
 * `schedule:` is the only one Actions has, and its entries sit directly under
 * it with no key between:
 *
 *   schedule:
 *     - cron: "0 <minute-spec> etc"
 *
 * The parser was written when no workflow here had a schedule — `health-check.yml`
 * shipped with its own commented out — so the first live one failed to parse
 * rather than being checked, which under rule E reads as "this checker's parser
 * stopped understanding the file". That is the parser being right about its own
 * limits and is still a workflow going unchecked, so the shape is taught rather
 * than excepted: an entry that is not a `cron:` mapping is refused exactly as
 * loudly as before.
 */
const SEQUENCE_TRIGGERS = new Set(["schedule"]);

class WorkflowShapeError extends Error {}

function stripComments(text) {
  return text
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
}

export function deploysSomething(text) {
  const code = stripComments(text);
  return DEPLOY_COMMANDS.some((re) => re.test(code));
}

function unquote(value) {
  const t = value.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function flowSequence(value) {
  return value
    .slice(1, -1)
    .split(",")
    .map((item) => unquote(item))
    .filter((item) => item !== "");
}

/**
 * The `on:` block, and nothing else in the file.
 *
 * Returns a Map of trigger name → null (no configuration) or an object of
 * `key → string[] | string | null`. Two levels is all GitHub's trigger syntax
 * needs for the keys these rules read.
 *
 * Anything STRANGER throws. Anything DEEPER is a split, and the earlier comment
 * here claimed the throw covered both: under `pull_request` and `push` — the two
 * triggers whose filters a rule reads — a nested key throws, because flattened
 * it can overwrite the very filter rule A inspects. Under every other trigger it
 * is flattened into the depth-2 object, which is how health-check.yml's
 * `workflow_dispatch.inputs.force_redeploy.description` arrives as
 * `config.description` rather than as an error.
 */
export function parseOnBlock(text, file = "<input>") {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^(?:on|"on"|'on')\s*:/.test(line));
  if (start === -1) {
    throw new WorkflowShapeError(`${file}: no top-level \`on:\` key.`);
  }

  const inline = lines[start].replace(/^(?:on|"on"|'on')\s*:/, "").trim();
  if (inline !== "" && !inline.startsWith("#")) {
    if (inline.startsWith("[") && inline.endsWith("]")) {
      return new Map(flowSequence(inline).map((name) => [name, null]));
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(inline)) {
      return new Map([[inline, null]]);
    }
    throw new WorkflowShapeError(`${file}:${start + 1}: \`on: ${inline}\` is a shape this checker does not understand.`);
  }

  // The block runs until the next line that is neither blank nor a comment and
  // sits at column 0 — i.e. the next top-level key.
  const body = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    const bare = line.trim();
    if (bare === "" || bare.startsWith("#")) continue;
    if (line.search(/\S/) === 0) break;
    body.push({ line: i + 1, text: line });
  }
  if (body.length === 0) {
    throw new WorkflowShapeError(`${file}: \`on:\` declares no triggers.`);
  }

  const triggerIndent = body[0].text.search(/\S/);
  const triggers = new Map();
  let current = null;
  let currentKey = null;
  let configIndent = null;

  for (const { line, text: raw } of body) {
    const indent = raw.search(/\S/);
    const content = raw.trim();

    if (indent === triggerIndent) {
      const m = content.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/);
      if (!m) {
        throw new WorkflowShapeError(`${file}:${line}: \`${content}\` is not a trigger this checker understands.`);
      }
      const [, name, value] = m;
      current = null;
      currentKey = null;
      configIndent = null;
      if (value === "" || value.startsWith("#")) {
        triggers.set(name, null);
        current = name;
      } else {
        throw new WorkflowShapeError(`${file}:${line}: inline trigger value \`${value}\` is a shape this checker does not understand.`);
      }
      continue;
    }

    if (current === null) {
      throw new WorkflowShapeError(`${file}:${line}: indented line with no trigger above it.`);
    }

    const listItem = content.match(/^-\s*(.+)$/);
    if (listItem) {
      if (SEQUENCE_TRIGGERS.has(current)) {
        const entry = listItem[1].match(/^cron\s*:\s*(.+)$/);
        if (!entry) {
          throw new WorkflowShapeError(`${file}:${line}: \`${content}\` is not a \`cron:\` entry, and \`${current}:\` takes nothing else.`);
        }
        if (triggers.get(current) === null) triggers.set(current, {});
        const scheduleConfig = triggers.get(current);
        if (!Array.isArray(scheduleConfig.cron)) scheduleConfig.cron = [];
        const expression = unquote(entry[1]);
        if (expression.trim() === "") {
          throw new WorkflowShapeError(`${file}:${line}: empty \`cron:\` expression.`);
        }
        scheduleConfig.cron.push(expression);
        continue;
      }
      if (currentKey === null) {
        throw new WorkflowShapeError(`${file}:${line}: list item with no key above it.`);
      }
      const config = triggers.get(current);
      if (!Array.isArray(config[currentKey])) config[currentKey] = [];
      config[currentKey].push(unquote(listItem[1]));
      continue;
    }

    const keyed = content.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
    if (!keyed) {
      throw new WorkflowShapeError(`${file}:${line}: \`${content}\` is a shape this checker does not understand.`);
    }
    const [, key, value] = keyed;
    if (configIndent === null) configIndent = indent;
    // Depth 3 and beyond is flattened into the depth-2 object, which is
    // harmless for `workflow_dispatch.inputs` and is a rule A bypass under the
    // two triggers a rule reads: `pull_request: {branches: [main], x: {branches:
    // ['**']}}` flattens to `branches: ['**']` and passes. GitHub's own schema
    // rejects an unknown key there, so this was never exploitable in a workflow
    // that runs — but "the workflow had to be invalid" is somebody else's
    // validator holding this guard up, which is not a bound this file gets to
    // rely on. Refused here, and only here, so the depth-3 shape the repository
    // legitimately uses keeps parsing.
    if (indent > configIndent && FILTERED_TRIGGERS.has(current)) {
      throw new WorkflowShapeError(`${file}:${line}: \`${key}:\` is nested inside \`${current}:\`, and this checker reads that trigger's filters. Flattening it would let a nested key overwrite the filter a rule reads.`);
    }
    if (triggers.get(current) === null) triggers.set(current, {});
    const config = triggers.get(current);
    currentKey = key;
    if (value === "" || value.startsWith("#")) {
      config[key] = null;
    } else if (value.startsWith("[") && value.endsWith("]")) {
      config[key] = flowSequence(value);
    } else {
      config[key] = unquote(value);
    }
  }

  return triggers;
}

function describe(value) {
  if (value === null || value === undefined) return "(absent)";
  if (Array.isArray(value)) return `[${value.join(", ")}]`;
  return String(value);
}

/**
 * @param {{name: string, text: string}[]} files
 * @returns {{problems: {rule: string, file: string, message: string}[], counts: object}}
 */
export function analyse(files) {
  const problems = [];
  const fail = (rule, file, message) => problems.push({ rule, file, message });

  let ci = 0;
  let deploy = 0;
  const fullChecks = files.find(({ name }) => name === FULL_CHECKS_FILE)?.text ?? "";
  const suites = fullCheckSuites(fullChecks);

  for (const { name, text } of files) {
    let triggers;
    try {
      triggers = parseOnBlock(text, name);
    } catch (error) {
      fail("PARSE", name, error.message);
      continue;
    }

    // E — a workflow with no triggers is dead configuration, and is refused.
    //
    // E used to be described as "what makes this whole checker fail loudly
    // instead of passing everything" when the parser breaks. It is not, and the
    // claim was unfalsifiable in the most literal way: `parseOnBlock` THROWS for
    // every degenerate shape except an empty flow sequence, so `on: []` is the
    // only input that reaches E, no self-test case used it, and neutering E was
    // invisible to the suite. There is a case for it now.
    //
    // What actually backstops a broken parser is a pair of assertions elsewhere:
    // the self-test's good-corpus `counts` check (a parser returning nothing
    // classifies zero CI and zero deploy workflows) and the positive rule cases
    // (each expects a named rule to fire, which a parser returning nothing
    // cannot produce). The live run repeats the first: `counts.ci === 0 ||
    // counts.deploy === 0` exits non-zero before any problem list is printed.
    if (triggers.size === 0) {
      fail("E", name, "declares no triggers — either the file is dead configuration or this checker's parser stopped understanding it.");
      continue;
    }

    const named = /^deploy-.+\.ya?ml$/.test(name);
    const deploys = deploysSomething(text);

    // NAME — the filename convention IS the classification, so it is checked in
    // both directions rather than trusted.
    if (deploys && !named) {
      fail("NAME", name, "runs a deploy command but is not named `deploy-*.yml`, so the deploy rules below never applied to it. Rename it.");
    }
    if (named && !deploys) {
      fail("NAME", name, "is named `deploy-*.yml` but runs no deploy command. The name excuses a workflow from having to run on pull requests, so wearing it without deploying is an exemption in disguise.");
    }

    const isDeploy = named || deploys;
    if (isDeploy) deploy += 1;

    const pr = triggers.has("pull_request");

    // B — the security half. A deploy triggered by a pull request from a branch
    // pushed here would run unreviewed code with the account's credentials.
    // Said as "a branch" and not "a fork" deliberately: a fork's run inherits no
    // secrets, so naming it would hand anybody tripping this rule a rationale
    // they can refute in ten seconds — and the natural next move after refuting
    // a guard's stated reason is to delete the guard.
    if (isDeploy && pr) {
      fail("B", name, "is a deploy workflow with a `pull_request` trigger. A pull request opened here runs unreviewed code with the account's credentials — a same-repo run is trusted by Actions, unlike a fork's; deploy workflows are `push`-only.");
    }

    // B — `workflow_run` fires after another workflow finishes, with the base
    // branch's secrets and a writable token, and the run it chains off may have
    // been a fork's pull request. It is the classic escalation: CI is allowed to
    // run untrusted code precisely because it holds nothing, and this hands the
    // result of that run the credentials CI was denied. It is forbidden on
    // deploy workflows rather than everywhere, because a non-deploy workflow
    // that acquires one is caught by the pair above it — anything that reaches a
    // deploy command is a deploy workflow by `deploysSomething`, whatever it is
    // named. Nothing in this repository uses `workflow_run`.
    if (isDeploy && triggers.has("workflow_run")) {
      const config = triggers.get("workflow_run");
      const workflows = config === null ? undefined : config.workflows;
      const types = config === null ? undefined : config.types;
      const exact =
        name === PREVIEW_DEPLOY_FILE &&
        triggers.size === 1 &&
        Object.keys(config ?? {}).length === 2 &&
        Array.isArray(workflows) && workflows.length === 1 && workflows[0] === PREVIEW_BUILD_NAME &&
        Array.isArray(types) && types.length === 1 && types[0] === "completed";
      if (!exact) {
        fail("B", name, `is a deploy workflow triggered by \`workflow_run\`. That chains production credentials onto the completion of another workflow, which may itself have been triggered by a fork's pull request; deploy workflows are \`push\`-only, and only ${PREVIEW_DEPLOY_FILE} may chain, exactly on \`workflows: [${PREVIEW_BUILD_NAME}]\` with \`types: [completed]\` and no other trigger.`);
      }
    }

    // B — the merge queue. `merge_group` runs the queue's trial commit, which
    // is a pull request's code that has not landed, with repository secrets.
    // A deploy there ships a commit main may never contain: the queue drops a
    // group whose checks fail, and the deploy has already happened. It also
    // must not reach production by the back door: promote-production.yml
    // starts a deploy only for a CI run whose event is `push`.
    if (isDeploy && triggers.has("merge_group")) {
      fail("B", name, "is a deploy workflow with a `merge_group` trigger. A merge group is the merge queue's trial commit, not main; deploy workflows are `push`-only.");
    }

    // B2 — `pull_request_target` runs with the base branch's secrets and a
    // writable token while checking out a contributor's changes on request.
    // Nothing here uses it and nothing here should; it is the shape that turns
    // "we widened CI" into a credential leak.
    // The auto-merge policy check was its one allowance; it was removed with
    // that check (Dev, 2026-11-30), so the trigger is refused everywhere.
    if (triggers.has("pull_request_target")) {
      fail("B", name, "uses `pull_request_target`, which hands a fork's pull request the base branch's secrets. Use `pull_request`.");
    }

    // A — the bug this file was written for, and the three sibling keys that
    // reproduce it exactly. Reading `branches:` alone was the original guard,
    // and it passed all three silently: `branches-ignore: ['**']` runs the
    // workflow on NO pull request at all, which is strictly worse than the bug
    // being fixed; `paths:` is the filter every workflow header here spends a
    // paragraph forbidding; `types:` without the default set stops the workflow
    // re-running as the pull request evolves. Absence is the only free pass,
    // plus the one documented allowance below.
    if (pr) {
      const config = triggers.get("pull_request");

      for (const key of PR_FILTER_KEYS) {
        const value = config === null ? undefined : config[key];
        if (value === undefined) continue;
        // `branches: ['**']` is spelling the default out, and is accepted. No
        // such allowance exists for the other three: there is no way to write
        // `paths:` that means "every path", you write no `paths:` key.
        if (
          key === "branches" &&
          Array.isArray(value) &&
          value.length === 1 &&
          value[0] === EVERY_BRANCH
        ) {
          continue;
        }
        fail(
          "A",
          name,
          `restricts \`pull_request\` with \`${key}: ${value === null ? "(empty)" : describe(value)}\`. A pull request outside that filter then runs no checks at all — not a failing check, none. Remove the \`${key}:\` key.`
        );
      }

      // `types:` is not a yes/no filter: the question is whether the three
      // events that make a pull request get checked as it evolves survive it.
      const types = config === null ? undefined : config.types;
      if (types !== undefined) {
        const declared = Array.isArray(types) ? types : types === null ? [] : [String(types)];
        const editOnly = EDIT_ONLY.has(name) && declared.length === 1 && declared[0] === "edited";
        const missing = REQUIRED_PR_TYPES.filter((t) => !declared.includes(t));
        if (missing.length > 0 && !editOnly) {
          fail(
            "A",
            name,
            `restricts \`pull_request\` to types ${types === null ? "(empty)" : describe(types)}, which drops ${missing.join(", ")}. Those three are the default set, and without them a pull request is not checked when it is opened, when it is pushed to, or when it is reopened. Remove the \`types:\` key.`
          );
        }
      }
    }

    // M — the merge queue asks for every required check on its trial commit,
    // and a required check whose workflow does not listen never reports: the
    // pull request waits in the queue until it times out, with nothing red to
    // read. Which checks are required is a GitHub setting this repository
    // cannot read from a workflow, so the rule is the property that holds
    // whichever they are: a workflow that grades pull requests grades merge
    // groups. `types: [checks_requested]` is the event's only activity, and
    // it is spelled out so a later one does not start runs nobody chose.
    // pr-description.yml grades nothing (see EDIT_ONLY) and is excused.
    const gradesPullRequests = pr && !isDeploy && !EDIT_ONLY.has(name) && !PR_TEARDOWN_ONLY.has(name);
    if (gradesPullRequests && !triggers.has("merge_group")) {
      fail("M", name, "runs on `pull_request` but not on `merge_group`. A required check from this workflow would never report on a merge queue's trial commit, and the queue would wait on it forever. Add `merge_group:` with `types: [checks_requested]`.");
    }
    if (triggers.has("merge_group")) {
      const config = triggers.get("merge_group");
      const keys = config === null ? [] : Object.keys(config);
      const types = config === null ? undefined : config.types;
      const exact = keys.length === 1 && Array.isArray(types) && types.length === 1 && types[0] === "checks_requested";
      if (!exact) {
        fail("M", name, `has \`merge_group\` with ${keys.length === 0 ? "no configuration" : keys.map((key) => `\`${key}: ${describe(config[key])}\``).join(", ")}. It must be exactly \`types: [checks_requested]\`: a branch filter there is a required check that never reports for the branches it leaves out.`);
      }
    }

    if (!isDeploy && (triggers.has("push") || pr)) ci += 1;

    // P — one check before a merge. A second workflow on `pull_request` is a
    // second thing to wait for, and nothing else would notice it come back.
    if (pr && !isDeploy && !ON_PULL_REQUEST.has(name)) {
      fail("P", name, `has a \`pull_request\` trigger. A pull request runs one check, ${MERGE_CHECK_FILE}; put the suite in ${FULL_CHECKS_FILE}, or the guard in fast-guards.yml, which \`pnpm check\` runs.`);
    }
    const skippable = name === MERGE_CHECK_FILE ? mergeCheckProblem(text) : undefined;
    if (skippable) fail("P", name, skippable);

    // F — a suite that only runs when called must be called by the full checks.
    if (!isDeploy && triggers.has("workflow_call") && !CALLED_BY_DEPLOYS.has(name) && fullChecks && !suites.includes(name)) {
      fail("F", name, `runs only when another workflow calls it, and ${FULL_CHECKS_FILE} does not. Call it there, or name it in CALLED_BY_DEPLOYS.`);
    }
    // F — and the full checks' last job must wait for every one it calls.
    if (name === FULL_CHECKS_FILE) {
      const waits = /^  verdict:\n(?:    .*\n)*?    needs: \[([^\]]*)\]/m.exec(text)?.[1].split(",").map((item) => item.trim()) ?? [];
      for (const [, job] of text.matchAll(/^  ([\w-]+):\n(?:    .*\n)*?    uses: \.\/\.github\/workflows\//gm)) {
        if (!waits.includes(job)) fail("F", name, `calls \`${job}\` but its \`verdict\` job does not need it, so that suite could fail and main still read as green.`);
      }
    }

    // D — the anchor. Without it, deleting a `pull_request:` trigger outright
    // would escape rule A silently. A workflow that runs on pushes to `main` is
    // a workflow whose jobs are meant to see this repository's code; running
    // them only after the merge is checking the wrong side of the door.
    if (!isDeploy && triggers.has("push") && !pr && !PUSH_WITHOUT_PULL_REQUEST.has(name)) {
      fail("D", name, "runs on `push` but not on `pull_request`, so its jobs only see code that has already landed.");
    }

    // C — the push lane is unchanged and must stay that way: it is the deploy
    // workflows' neighbour, not a pull request's check. The one exception is
    // preview-build.yml, which takes exactly `branches-ignore: [main]` and
    // nothing else under `push:` (see "THE PREVIEW PUSH LANE" in the header).
    if (triggers.has("push")) {
      const config = triggers.get("push");
      if (name === PREVIEW_FILE) {
        const keys = config === null ? [] : Object.keys(config);
        const ignored = config === null ? undefined : config["branches-ignore"];
        const exact =
          keys.length === 1 &&
          Array.isArray(ignored) &&
          ignored.length === PREVIEW_PUSH_IGNORED.length &&
          ignored.every((branch, i) => branch === PREVIEW_PUSH_IGNORED[i]);
        if (!exact) {
          fail("C", name, `has \`push:\` with ${keys.length === 0 ? "no configuration" : keys.map((key) => `\`${key}: ${describe(config[key])}\``).join(", ")}. ${PREVIEW_FILE} may take exactly \`branches-ignore: [main]\` and no other push key.`);
        }
      } else {
        const branches = config === null ? undefined : config.branches;
        const onlyMain = Array.isArray(branches) && branches.length === 1 && branches[0] === "main";
        if (!onlyMain) {
          fail("C", name, `has \`push: branches: ${describe(branches)}\`, and it must be [main]. Every push run of this repository is a run against the default branch.`);
        }
      }
    }
  }

  return { problems, counts: { files: files.length, ci, deploy } };
}

function readWorkflows() {
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .sort()
    .map((name) => ({ name, text: readFileSync(join(DIR, name), "utf8") }));
}

/**
 * The checker, checked. Each case breaks exactly one thing and asserts the rule
 * that must fire — a self-test that only proves the good corpus passes is a
 * self-test that a `return []` also passes.
 */
function selfTest() {
  const good = [
    { name: "merge-check.yml", text: "name: A\non:\n  merge_group:\n    types: [checks_requested]\n  pull_request:\n  push:\n    branches: [main]\njobs: {}\n" },
    { name: "deploy-mcp.yml", text: "name: B\n# never on pull_request, see header\non:\n  push:\n    branches: [main]\n    paths:\n      - \"apps/mcp/**\"\n  workflow_dispatch:\njobs:\n  d:\n    steps:\n      - run: pnpm exec wrangler deploy\n" },
    { name: "health-check.yml", text: "name: C\non:\n  workflow_dispatch:\njobs: {}\n" },
    { name: "gateway-health.yml", text: "name: D\non:\n  schedule:\n    - cron: \"*/15 * * * *\"\n  workflow_dispatch:\njobs: {}\n" },
  ];

  const rulesFor = (files) => analyse(files).problems.map((p) => `${p.rule} ${p.file}`);

  const clean = analyse(good);
  if (clean.problems.length !== 0) {
    throw new Error("self-test: the good corpus must report nothing, got " + JSON.stringify(clean.problems));
  }
  if (clean.counts.ci !== 1 || clean.counts.deploy !== 1) {
    throw new Error("self-test: the good corpus must classify one CI and one deploy workflow, got " + JSON.stringify(clean.counts));
  }

  // The case table lives in check-workflow-triggers.cases.mjs.
  const cases = selfTestCases;

  for (const [label, files, expected] of cases) {
    const got = rulesFor(files);
    const same = got.length === expected.length && got.every((r, i) => r === expected[i]);
    if (!same) {
      throw new Error(`self-test: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`);
    }
  }

  // The parser refuses what it does not understand rather than returning an
  // empty trigger set, which would read as "no rules apply".
  let threw = false;
  try {
    parseOnBlock("on:\n  pull_request: [opened]\njobs: {}\n", "x.yml");
  } catch (error) {
    threw = error instanceof WorkflowShapeError;
  }
  if (!threw) throw new Error("self-test: the parser accepted a shape it does not understand.");

  console.log(`ok   self-test passed (${cases.length + 2} cases)`);
}

let invokedAs = null;
try {
  invokedAs = process.argv[1] ? realpathSync(process.argv[1]) : null;
} catch {
  invokedAs = null;
}
if (invokedAs && import.meta.url === pathToFileURL(invokedAs).href) {
  if (process.argv.slice(2).includes("--self-test")) {
    selfTest();
    process.exit(0);
  }

  const files = readWorkflows();
  const { problems, counts } = analyse(files);

  // A scan that matched nothing is not a pass. Both sets must be non-empty:
  // this repository has test workflows and it has deploy workflows, and a run
  // reporting otherwise found a wrong directory or a broken parser.
  if (counts.ci === 0 || counts.deploy === 0) {
    console.error(
      `Examined ${counts.files} workflow file(s) and classified ${counts.ci} as CI and ${counts.deploy} as deploys.\n\n` +
        "Both sets must be non-empty. A checker that matches nothing is not a\n" +
        "checker that passes — it has stopped reading the workflows."
    );
    process.exit(1);
  }

  // Without either file, rules P and F have nothing to hold.
  for (const needed of [MERGE_CHECK_FILE, FULL_CHECKS_FILE]) {
    if (!files.some(({ name }) => name === needed)) problems.push({ rule: "P", file: needed, message: "is missing: it is half of how a change is checked (one check before a merge, every suite after)." });
  }

  if (problems.length > 0) {
    console.error("Workflow triggers break the rules in this script's header:\n");
    for (const p of problems) console.error(`  [${p.rule}] ${p.file}: ${p.message}`);
    console.error("");
    process.exit(1);
  }

  console.log(
    `OK — ${counts.ci} workflow(s) run on pull requests or main, one of them the merge check, ` +
      `${counts.deploy} deploy workflow(s) accept none, and every push filter is [main].`
  );
}

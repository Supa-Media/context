#!/usr/bin/env node
/**
 * Frees the storage keys that finished made-up people hold on pull request #1570's preview (SUPA-334).
 *
 * Every new person on a preview gets their own bucket and Cloudflare key, and all previews share one Cloudflare account
 * with a limit on keys. The sign-up checks leave their people behind, so the keys run out and new sign-ups get no
 * storage. Deleting a person the way the app does (`functions/accessTakeAway.ts`) hands the key back; nothing else here does.
 *
 * Dry run unless DELETE_PEOPLE is "true": it reads, prints counts and stops. A real run deletes one person, or up to 10
 * when PEOPLE asks. It deletes only someone who passes every line of `reasonToKeep`, read again just before; and it
 * stops at the first thing it did not expect, leaving any queued row where it is and never adding a second.
 *
 * Cloudflare is only read (`keyReader`); Context's own job revokes the key. This log is public: counts and fixed
 * sentences only, never a number, a name, an id, a key's name or what a command printed, errors included.
 *
 * Run by .github/workflows/preview-people-cleanup.yml, by hand, from main.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { cloudflareApi } from "../packages/sandbox/src/cleanup.mjs";
import { listAccountTokens, previewTokenOf } from "../packages/sandbox/src/teardown.mjs";
import { StepError } from "./staging-browser-use-e2e.mjs";
import { convex, pause } from "./staging-text-signup-live.mjs";

/** The one preview this may touch, and the exact commit it must still be on. Not inputs, on purpose. */
export const PR = 1570;
export const HEAD = "88d76e53015d32f390387d23d7c52bedec90ea11";
export const BRANCH = "mr-beast/supa334-qa-preview";
const PREVIEW = `pr${PR}`;

/** 10:16 PM ET, Dec 24, 2026: just after the last finished check ended. Anyone newer may belong to a check still owed. */
export const CUTOFF = Date.parse("2026-12-25T03:16:00Z");
export const MAX_PEOPLE = 10;
/** `convex data` stops at its limit without saying so: a table this long may be cut short, so it stops the run. */
export const ROW_LIMIT = 5000;
const ERASE_POLLS = 30;
const POLL_MS = 10_000;
/** How often a list that shifts while it is read is read again before it counts. */
const LOOKS = 3;
/** GitHub's list of runs and its total disagree in about half of reads on a busy night. Each check may ask again this often in all: two minutes. */
export const RUN_RETRIES = 24;
const RUN_POLL_MS = 5_000;
/** Nobody new is started after this long, so the workflow's 90-minute limit never cuts a deletion in half. */
export const START_WITHIN_MS = 60 * 60_000;

/** Workflows that text or sign up made-up people on a preview. GitHub doesn't say which preview a run is on, so any counts. */
export const TEST_WORKFLOWS = [
  "about-you-preview.yml",
  "day-two-preview.yml",
  "text-signup-preview.yml",
  "text-tex-handoff-preview.yml",
  "lab-preview-chat.yml",
];
/** Building and deploying #1570 itself: found by its branch, in the run's own field or its title (`run-name`). */
const DEPLOY_WORKFLOWS = ["preview-build.yml", "deploy-preview.yml"];
/** Every way a run can be unfinished. Asked for by status, since a re-run of an old run keeps its old place in
 *  the list; and running first and last, so one that starts, or goes back to waiting between two jobs, meanwhile is seen.
 *  Queued ones are asked for once more at the very end: the answers can take a while, and a new test joins there. */
export const UNFINISHED = ["in_progress", "requested", "pending", "waiting", "queued", "in_progress", "queued"];

export const TABLES = [
  "users",
  "phoneLinks",
  "signInEmails",
  "waitlist",
  "workspaceMembers",
  "storageBindings",
  "managedStorageMigrations",
  "managedErasures",
  "accessTakeAways",
];
/** Never empty on a preview people signed up on; an empty answer means the read went wrong. */
const NEVER_EMPTY = ["users", "phoneLinks", "waitlist", "workspaceMembers", "storageBindings"];

const FICTIONAL = /^\+1[2-9][0-9]{2}55501[0-9]{2}$/;
/** Fictional numbers that belong to someone: the seeded personas, the spare test user and the app-store reviewer. */
export const KEPT_NUMBERS = ["+12125550101", "+12125550102", "+12125550103", "+12125550190", "+12025550123"];
const ID = /^[a-z0-9]{20,40}$/;

const stop = (message) => {
  throw new StepError(message);
};
const before = (at) => Number.isFinite(at) && at < CUTOFF;
const bucketOf = (workspaceId) => `${PREVIEW}-ctx-${workspaceId}`;
const keyNameOf = (workspaceId) => `Context — ${bucketOf(workspaceId)}`;

/** What this run may do. Refuses anything but main, a plain true or false, and 1 to 10 people. */
export function settings(env) {
  if (env.GITHUB_REF !== "refs/heads/main") stop("This runs only from main.");
  for (const name of ["CONVEX_DEPLOY_KEY", "PREVIEW_R2_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "GH_TOKEN", "GITHUB_REPOSITORY"]) {
    if (!env[name]) stop(`${name} is required.`);
  }
  if (!env.CONVEX_DEPLOY_KEY.startsWith("preview:")) stop("CONVEX_DEPLOY_KEY must be the preview deploy key.");
  const asked = env.DELETE_PEOPLE || "false";
  if (asked !== "true" && asked !== "false") stop("DELETE_PEOPLE must be true or false.");
  const people = env.PEOPLE || "1";
  if (!/^([1-9]|10)$/.test(people)) stop(`PEOPLE must be a whole number from 1 to ${MAX_PEOPLE}.`);
  return { real: asked === "true", people: Number(people) };
}

/** Rows from `convex data --format jsonLines`. A line it can't read, or a table at the limit, stops the run. */
export function parseTable(text, table, limit = ROW_LIMIT) {
  const lines = String(text).split("\n").filter((line) => line.trim() !== "");
  if (lines.length >= limit) stop(`${table}: the table reached the read limit, so it may be cut short.`);
  if (lines.length === 0 && NEVER_EMPTY.includes(table)) stop(`${table}: the table came back empty.`);
  return lines.map((line) => {
    let row = null;
    try {
      row = JSON.parse(line);
    } catch {
      // Named below without the line itself.
    }
    if (typeof row?._id !== "string") stop(`${table}: a row could not be read.`);
    return row;
  });
}

/** Stops unless #1570 is open on the exact commit, with no build of it and no preview test waiting or running. */
export async function checkGitHub(env, { fetchImpl = fetch, wait = pause } = {}) {
  const get = async (path) => {
    let body = null;
    try {
      const response = await fetchImpl(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/${path}`, {
        headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json" },
      });
      if (response.ok) body = await response.json();
    } catch {
      // Refused below: not knowing is a reason to stop.
    }
    return body ?? stop("GitHub: could not check the pull request and the running tests.");
  };
  const pullIsRight = async () => {
    const pull = await get(`pulls/${PR}`);
    if (pull.state !== "open") stop(`#${PR} is not open.`);
    if (pull.head?.sha !== HEAD) stop(`#${PR} is not on the commit this was written for.`);
  };
  /** Stops on any test in GitHub's answer, even one that is still short; says whether the answer was whole. */
  const look = async (status) => {
    const { workflow_runs: runs, total_count: total } = await get(`actions/runs?status=${status}&per_page=100`);
    for (const run of Array.isArray(runs) ? runs : []) {
      const uses = (file) => String(run?.path).split("@")[0] === `.github/workflows/${file}`;
      const ours = run?.head_branch === BRANCH || String(run?.display_title).includes(` ${BRANCH} `);
      const file = TEST_WORKFLOWS.find(uses) ?? (ours ? DEPLOY_WORKFLOWS.find(uses) : undefined);
      if (file) stop(`${file} is waiting or running; try again when it is done.`);
    }
    return Array.isArray(runs) && total === runs.length;
  };
  await pullIsRight();
  let retries = RUN_RETRIES;
  for (const status of UNFINISHED) {
    // The list and its total disagree for a moment while runs start and end, and past one page they always do.
    while (!(await look(status))) {
      if (retries <= 0) stop("GitHub: could not check the pull request and the running tests.");
      retries -= 1;
      await wait(RUN_POLL_MS);
    }
  }
  // Last, and at once: a test that left the queue since, and #1570 closed or changed while the lists settled.
  await look("in_progress");
  await pullIsRight();
}

/** The only way this script reaches Cloudflare: a GET of the previews' list of keys. Anything else throws, unsent. */
export function keyListFetch(env, fetchImpl) {
  const list = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/tokens?`;
  return async (url, init) => {
    if (init?.method !== "GET" || !String(url).startsWith(list)) throw new Error("only the list of keys may be read");
    const response = await fetchImpl(url, init);
    // `cloudflareApi` reads a 404 as "nothing there"; here that would look like every key is gone.
    if (response.status === 404) throw new Error("no list");
    return response;
  };
}

/** Every key in the previews' Cloudflare account. */
export function keyReader(env, { fetchImpl = fetch, wait = pause } = {}) {
  const api = cloudflareApi(env.PREVIEW_R2_API_TOKEN, { fetchImpl: keyListFetch(env, fetchImpl), wait });
  return async () => {
    let keys = [];
    try {
      keys = await listAccountTokens(api, env.CLOUDFLARE_ACCOUNT_ID);
    } catch {
      // Refused below, without the message: it can hold the account's id.
    }
    // A key made or revoked elsewhere while the pages are read can move one onto two pages.
    keys = [...new Map(keys.map((key) => [key?.id, key])).values()];
    return keys.length > 0 ? keys : stop("Cloudflare: could not read the list of keys.");
  };
}

const previewKeys = (keys) => keys.filter((key) => previewTokenOf(key?.name)?.pr === String(PR));

/** Why this made-up account stays, or null when it may be deleted. Every line must hold. */
function reasonToKeep(user, t, keys) {
  if (KEPT_NUMBERS.includes(user.phone)) return "a seeded, spare or reviewer number";
  if (!before(user._creationTime)) return "account is too new";
  if (user.email !== undefined || t.signInEmails.some((row) => row.userId === user._id)) return "has an email";
  if (t.users.filter((row) => row.phone === user.phone).length !== 1) return "number is on more than one account";
  const links = t.phoneLinks.filter((row) => row.phone === user.phone || row.userId === user._id);
  if (links.length !== 1 || links[0].phone !== user.phone || links[0].userId !== user._id) return "number and account don't match one to one";
  const waits = t.waitlist.filter((row) => row.phone === user.phone);
  if (waits.length === 0 || waits.some((row) => row.status !== "admitted" || row.source !== "staff" || row.admittedBy !== undefined)) return "not let in by a check";
  if (!waits.every((row) => before(row.joinedAt) && before(row._creationTime)) || !before(links[0].linkedAt)) return "number was used again too recently";
  const mine = t.workspaceMembers.filter((row) => row.userId === user._id);
  if (mine.length !== 1 || mine[0].role !== "owner") return "not the owner of exactly one workspace";
  const { workspaceId } = mine[0];
  if (t.workspaceMembers.filter((row) => row.workspaceId === workspaceId).length !== 1) return "someone else is in the workspace";
  if (t.managedStorageMigrations.some((row) => row.workspaceId === workspaceId)) return "a storage move is under way";
  if (t.accessTakeAways.some((row) => JSON.stringify(row).includes(user._id) || JSON.stringify(row).includes(workspaceId))) return "a deletion is already queued";
  if (t.managedErasures.some((row) => row.workspaceId === workspaceId)) return "a deletion is already queued";
  const bindings = t.storageBindings.filter((row) => row.workspaceId === workspaceId);
  if (bindings.length === 0) return "has no storage, so no key to free";
  if (bindings.length !== 1 || bindings[0].bucket !== bucketOf(workspaceId)) return "storage isn't this preview's own";
  const named = keys.filter((key) => key?.name === keyNameOf(workspaceId));
  if (named.length !== 1 || !named[0].id || named[0].id !== bindings[0].accessKeyId) return "key isn't on Cloudflare's list under its exact name";
  if (!ID.test(user._id) || !ID.test(workspaceId)) return "an id has an unexpected shape";
  return null;
}

/** Who may be deleted, oldest first, and how many stay for each reason. */
export function pick(t, keys) {
  const made = t.users.filter((user) => typeof user.phone === "string" && FICTIONAL.test(user.phone));
  const ready = [];
  const kept = {};
  for (const user of made.sort((a, b) => a._creationTime - b._creationTime)) {
    const reason = reasonToKeep(user, t, keys);
    if (reason !== null) {
      kept[reason] = (kept[reason] ?? 0) + 1;
      continue;
    }
    const { workspaceId } = t.workspaceMembers.find((row) => row.userId === user._id);
    ready.push({ userId: user._id, workspaceId, keyId: keys.find((key) => key.name === keyNameOf(workspaceId)).id });
  }
  const bound = new Set(t.storageBindings.filter((row) => t.workspaceMembers.some((m) => m.workspaceId === row.workspaceId && made.some((user) => user._id === m.userId))).map((row) => row.accessKeyId));
  return { made: made.length, ready, kept, holding: previewKeys(keys).filter((key) => bound.has(key.id)).length };
}

/** The deployment commands this makes, each on #1570's preview only. The Cloudflare and GitHub keys never reach them. */
export function previewOf(env, run = convex) {
  const { PREVIEW_R2_API_TOKEN: _r2, GH_TOKEN: _gh, ...childEnv } = env;
  const read = (table) => parseTable(run(["data", table, "--limit", String(ROW_LIMIT), "--format", "jsonLines", "--preview-name", PREVIEW], childEnv), table);
  return {
    read,
    readAll: () => Object.fromEntries(TABLES.map((table) => [table, read(table)])),
    queue(userId, at) {
      const dir = mkdtempSync(join(tmpdir(), "preview-people-"));
      try {
        const file = join(dir, "row.jsonl");
        // As the app queues it (`lib/accessHandOff/takeAway.ts`). Never a workspace id: other kinds delete by it.
        writeFileSync(file, `${JSON.stringify({ kind: "account", userId, at, attempt: 0 })}\n`);
        run(["import", "--table", "accessTakeAways", "--append", "--yes", "--format", "jsonLines", "--preview-name", PREVIEW, file], childEnv);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    takeAway: (id) => void run(["run", "--preview-name", PREVIEW, "functions/accessTakeAway:run", JSON.stringify({ id })], childEnv),
  };
}

/** Stops while any deletion is queued or unfinished: one at a time, and never on top of one that got stuck. */
function nothingUnfinished(t) {
  if (t.accessTakeAways.length > 0) stop("A deletion is still queued on the preview. Look at it first.");
  if (t.managedErasures.some((row) => row.status !== "done")) stop("A storage deletion has not finished on the preview. Look at it first.");
}

/** Deletes one person and proves it: read again, queue, read back, run, then check what went and what must still be there. */
async function deleteOne(person, { preview, listKeys, github, wait, now }) {
  await github();
  const keysBefore = await listKeys();
  const t = preview.readAll();
  nothingUnfinished(t);
  const same = (other) => other.userId === person.userId && other.workspaceId === person.workspaceId && other.keyId === person.keyId;
  if (!pick(t, keysBefore).ready.some(same)) stop("The next person changed since they were picked. Nothing was queued for them.");
  // Again: reading the tables takes long enough for a test to start.
  await github();

  preview.queue(person.userId, now());
  // Theirs only: a sign-out or a rename on the preview shares this queue.
  const theirs = () => preview.read("accessTakeAways").filter((other) => other.userId === person.userId);
  const queued = theirs();
  const plain = ["_id", "_creationTime", "kind", "userId", "at", "attempt"];
  const [row] = queued;
  if (queued.length !== 1 || row.kind !== "account" || !ID.test(row._id) || Object.keys(row).some((field) => !plain.includes(field))) {
    stop("The queued deletion did not read back as written. It was not started; look at the queue.");
  }
  preview.takeAway(row._id);

  if (theirs().length > 0) stop("The deletion did not finish and is still queued. Look at it; don't add another.");
  const left = new Set(preview.read("users").map((user) => user._id));
  if (left.has(person.userId)) stop("The queue is empty but the account is still there.");
  if (t.users.some((user) => user._id !== person.userId && !left.has(user._id))) stop("Another account went missing during this deletion.");
  if (preview.read("storageBindings").some((binding) => binding.workspaceId === person.workspaceId)) stop("The account is gone but its storage is still connected.");

  for (let poll = 1; ; poll += 1) {
    const erasures = preview.read("managedErasures").filter((erasure) => erasure.workspaceId === person.workspaceId);
    if (erasures.length !== 1 || erasures[0].bucket !== bucketOf(person.workspaceId)) stop("The account is gone but its storage was not queued for deletion as expected.");
    const [{ status, token, lastError }] = erasures;
    if (status === "done" && token === "revoked" && lastError === undefined) break;
    if (status !== "pending") stop("The storage deletion ended without saying it revoked the key.");
    if (poll >= ERASE_POLLS) stop("The storage deletion did not finish in time.");
    await wait(POLL_MS);
  }
  // The list can lag, and a key can slip between two pages, so a wrong answer is asked for again before it counts.
  const seen = new Set();
  let still = true;
  const missing = () => previewKeys(keysBefore).some((key) => key.id !== person.keyId && !seen.has(key.id));
  for (let look = 1; look <= LOOKS && (still || missing()); look += 1) {
    if (look > 1) await wait(POLL_MS);
    const listed = await listKeys();
    still = listed.some((key) => key.id === person.keyId);
    for (const key of listed) seen.add(key.id);
  }
  if (still) stop("The key is still on Cloudflare's list.");
  if (missing()) stop("Another of this preview's keys went missing during this deletion.");
}

export async function main(env, { run = convex, fetchImpl = fetch, wait = pause, now = Date.now, log = console.log } = {}) {
  const { real, people } = settings(env);
  const github = () => checkGitHub(env, { fetchImpl, wait });
  const listKeys = keyReader(env, { fetchImpl, wait });
  const preview = previewOf(env, run);

  await github();
  const keys = await listKeys();
  const t = preview.readAll();
  const { made, ready, kept, holding } = pick(t, keys);
  log(real ? "Real run." : "Dry run: nothing is changed.");
  log(`made-up accounts on the preview: ${made}`);
  log(`can be deleted, each freeing one key: ${ready.length}`);
  for (const [reason, count] of Object.entries(kept).sort()) log(`kept, ${reason}: ${count}`);
  log(`keys held by this preview: ${previewKeys(keys).length}`);
  log(`of those, held by made-up accounts: ${holding}`);
  log(`keys in the whole Cloudflare account: ${keys.length}`);
  log(`deletions queued: ${t.accessTakeAways.length}`);
  log(`storage deletions not finished: ${t.managedErasures.filter((row) => row.status !== "done").length}`);
  if (!real) return;

  nothingUnfinished(t);
  const chosen = ready.slice(0, people);
  const started = now();
  let done = 0;
  try {
    for (const person of chosen) {
      if (now() - started > START_WITHIN_MS) stop("This run has gone on too long to start another person.");
      await deleteOne(person, { preview, listKeys, github, wait, now });
      done += 1;
      log(`deleted and checked: ${done} of ${chosen.length}`);
    }
  } finally {
    log(`finished: ${done} of ${chosen.length} asked for`);
  }
}

/** What a failure may print: this script's own sentences, and nothing else's. */
export const failureLine = (error) =>
  error instanceof StepError ? `Stopped: ${error.message}` : "Stopped: something unexpected failed. The details aren't printed because this log is public.";

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.env).catch((error) => {
    console.error(failureLine(error));
    process.exitCode = 1;
  });
}

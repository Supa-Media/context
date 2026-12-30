/**
 * Who `preview-people-cleanup.mjs` refuses to delete, when it stops, and what it may send and print. A small made-up
 * preview stands in for Convex, Cloudflare and GitHub; its `take away` does what Context's own job does.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { cloudflareApi } from "../packages/sandbox/src/cleanup.mjs";
import { BRANCH, CUTOFF, HEAD, KEPT_NUMBERS, ROW_LIMIT, RUN_RETRIES, START_WITHIN_MS, TABLES, TEST_WORKFLOWS, UNFINISHED, failureLine, keyListFetch, keyReader, main, parseTable, pick, settings } from "./preview-people-cleanup.mjs";

const OLD = CUTOFF - 60 * 60 * 1000;
const ACCOUNT = "acct0secret";
const ENV = {
  GITHUB_REF: "refs/heads/main",
  GITHUB_REPOSITORY: "Supa-Media/context",
  GH_TOKEN: "gh-secret",
  CONVEX_DEPLOY_KEY: "preview:team:project|deploy-secret",
  PREVIEW_R2_API_TOKEN: "r2-secret",
  CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
};
const REAL = { ...ENV, DELETE_PEOPLE: "true" };
const id = (kind, n) => `${kind}${String(n).padStart(4, "0")}`.padEnd(32, "x");
const keyName = (ws, pr = 1570) => `Context — pr${pr}-ctx-${ws}`;

/** A preview with `count` finished people, oldest first, plus one other preview's key. */
function world(count = 3) {
  const t = Object.fromEntries(TABLES.map((name) => [name, []]));
  const w = { t, keys: [{ id: "other-key", name: keyName("elsewhere", 1600) }], pull: { state: "open", head: { sha: HEAD } }, runs: {}, commands: [], requests: [], childEnvs: [], hooks: {} };
  for (let n = 1; n <= count; n += 1) addPerson(w, n);
  return w;
}

function addPerson(w, n, at = OLD + n) {
  const [user, ws, phone] = [id("user", n), id("ws", n), `+1${300 + n}5550142`];
  w.t.users.push({ _id: user, _creationTime: at, phone });
  w.t.phoneLinks.push({ _id: id("link", n), _creationTime: at, userId: user, phone, linkedAt: at });
  w.t.waitlist.push({ _id: id("wait", n), _creationTime: at, phone, status: "admitted", source: "staff", joinedAt: at });
  w.t.workspaceMembers.push({ _id: id("member", n), _creationTime: at, userId: user, workspaceId: ws, role: "owner" });
  w.t.storageBindings.push({ _id: id("binding", n), _creationTime: at, workspaceId: ws, bucket: `pr1570-ctx-${ws}`, accessKeyId: `key${n}` });
  w.keys.push({ id: `key${n}`, name: keyName(ws) });
}

/** What Context's own job does with a queued account. */
function takeAway(w, rowId) {
  const row = w.t.accessTakeAways.find((r) => r._id === rowId);
  const { workspaceId } = w.t.workspaceMembers.find((r) => r.userId === row.userId);
  const { bucket, accessKeyId } = w.t.storageBindings.find((r) => r.workspaceId === workspaceId);
  const drop = (name, gone) => (w.t[name] = w.t[name].filter((r) => !gone(r)));
  drop("accessTakeAways", (r) => r._id === rowId);
  drop("users", (r) => r._id === row.userId);
  for (const name of ["phoneLinks", "workspaceMembers"]) drop(name, (r) => r.userId === row.userId);
  drop("storageBindings", (r) => r.workspaceId === workspaceId);
  w.t.managedErasures.push({ _id: id("erase", w.t.managedErasures.length), workspaceId, bucket, tokenId: accessKeyId, status: "done", token: "revoked" });
  w.keys = w.keys.filter((key) => key.id !== accessKeyId);
}

async function play(w, env = ENV) {
  const lines = [];
  const run = (args, childEnv) => {
    w.commands.push(args);
    w.childEnvs.push(childEnv);
    assert.equal(args[args.indexOf("--preview-name") + 1], "pr1570", "every command names the one preview");
    if (args[0] === "data") {
      w.hooks.data?.(w, args[1]);
      return w.t[args[1]].map((row) => JSON.stringify(row)).join("\n");
    }
    if (args[0] === "import") {
      const row = JSON.parse(readFileSync(args.at(-1), "utf8"));
      w.t[args[2]].push({ _id: id("queue", w.commands.length), _creationTime: OLD, ...row });
      w.hooks.queued?.(w);
      return "";
    }
    assert.equal(args[0], "run");
    (w.hooks.takeAway ?? takeAway)(w, JSON.parse(args.at(-1)).id);
    return "";
  };
  const fetchImpl = async (url, init = {}) => {
    w.requests.push({ url, method: init.method ?? "GET", body: init.body });
    const { pathname, host, searchParams } = new URL(url);
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (host === "api.cloudflare.com") {
      if (w.hooks.cloudflare) return json(...w.hooks.cloudflare(w));
      const page = Number(searchParams.get("page"));
      return json({ success: true, result: w.keys.slice((page - 1) * 50, page * 50) });
    }
    if (pathname.endsWith("/pulls/1570")) {
      w.hooks.pullAsked?.(w);
      return json(w.pull);
    }
    assert.ok(pathname.endsWith("/actions/runs"));
    w.hooks.asked?.(w, searchParams.get("status"));
    if (w.hooks.githubDown) return json({}, 503);
    if (w.hooks.runs) return json(w.hooks.runs);
    const runs = Object.entries(w.runs).flatMap(([file, list]) => list.map((run) => ({ path: `.github/workflows/${file}`, ...run })));
    const unfinished = runs.filter((run) => run.status === searchParams.get("status"));
    return json({ total_count: unfinished.length, workflow_runs: unfinished });
  };
  let error = null;
  await main(env, { run, fetchImpl, wait: async () => w.hooks.wait?.(w), now: () => w.hooks.clock?.() ?? 1, log: (line) => lines.push(line) }).catch((e) => (error = e));
  if (error) lines.push(failureLine(error));
  return { log: lines.join("\n"), error };
}

const sent = (w, verb) => w.commands.filter(([name]) => name === verb).length;
const refuses = (w, reason) => {
  const { ready, kept } = pick(w.t, w.keys);
  assert.deepEqual(kept, { [reason]: 1 });
  assert.ok(!ready.some((person) => person.userId === id("user", 1)));
  assert.equal(ready.length, w.t.users.length - 1, "the others are still picked");
};
/** Nothing that names a person, a key or an account may be printed. */
const onlyCounts = (log) => assert.doesNotMatch(log, /user0|ws0|key\d|queue0|\+1\d|555|secret|pr1570-ctx|Context —|api\.|\{|\[/);

test("a dry run is the default: counts only, and nothing is written or started", async () => {
  const w = world(3);
  delete w.t.storageBindings.shift()._id;
  const { log, error } = await play(w);
  assert.equal(error, null);
  assert.match(log, /Dry run/);
  assert.match(log, /can be deleted, each freeing one key: 2\n/);
  assert.match(log, /has no storage, so no key to free: 1\n/);
  assert.match(log, /keys held by this preview: 3\nof those, held by made-up accounts: 2\n/);
  assert.match(log, /keys in the whole Cloudflare account: 4\n/);
  assert.equal(sent(w, "import") + sent(w, "run"), 0);
  onlyCounts(log);
});

test("a real run deletes one person, the oldest, and proves it", async () => {
  const w = world(3);
  const { log, error } = await play(w, REAL);
  assert.equal(error, null);
  assert.deepEqual(w.t.users.map((u) => u._id), [id("user", 2), id("user", 3)]);
  assert.deepEqual(w.keys.map((k) => k.id), ["other-key", "key2", "key3"]);
  assert.match(log, /deleted and checked: 1 of 1\nfinished: 1 of 1/);
  onlyCounts(log);
});

test("a batch goes one at a time: each person is queued, run and gone before the next is queued", async () => {
  const w = world(4);
  let most = 0;
  w.hooks.queued = () => (most = Math.max(most, w.t.accessTakeAways.length));
  const { error } = await play(w, { ...REAL, PEOPLE: "3" });
  assert.equal(error, null);
  assert.equal(most, 1);
  assert.equal(w.t.users.length, 1);
  assert.deepEqual(w.commands.map(([verb]) => verb).filter((verb) => verb !== "data"), ["import", "run", "import", "run", "import", "run"]);
});

test("the queued row is kind account with the user's id and no workspace id, and `run` is started, never `finish`", async () => {
  const w = world(2);
  let row;
  w.hooks.queued = () => ([row] = structuredClone(w.t.accessTakeAways));
  assert.equal((await play(w, REAL)).error, null);
  const { _id, _creationTime, ...written } = row;
  assert.deepEqual(written, { kind: "account", userId: id("user", 1), at: 1, attempt: 0 });
  const [command] = w.commands.filter(([verb]) => verb === "run");
  assert.deepEqual(command, ["run", "--preview-name", "pr1570", "functions/accessTakeAway:run", JSON.stringify({ id: _id })]);
});

test("settings: main only, true or false only, 1 to 10 people only", () => {
  assert.deepEqual(settings(ENV), { real: false, people: 1 });
  assert.deepEqual(settings({ ...REAL, PEOPLE: "10" }), { real: true, people: 10 });
  assert.throws(() => settings({ ...ENV, GITHUB_REF: "refs/heads/other" }), /only from main/);
  for (const DELETE_PEOPLE of ["yes", "1", "TRUE"]) assert.throws(() => settings({ ...ENV, DELETE_PEOPLE }), /true or false/);
  for (const PEOPLE of ["0", "11", "-1", "1.5", "all", "010", "1\n2"]) assert.throws(() => settings({ ...REAL, PEOPLE }), /1 to 10/);
  assert.throws(() => settings({ ...ENV, CONVEX_DEPLOY_KEY: "prod:x|y" }), /preview deploy key/);
  assert.throws(() => settings({ ...ENV, PREVIEW_R2_API_TOKEN: "" }), /required/);
});

const REFUSALS = {
  "account is too new": (w) => (w.t.users[0]._creationTime = CUTOFF),
  "has an email": (w) => (w.t.users[0].email = "a@example.com"),
  "number is on more than one account": (w) => w.t.users.push({ _id: id("user", 9), _creationTime: CUTOFF, phone: w.t.users[0].phone }),
  "number and account don't match one to one": (w) => (w.t.phoneLinks[0].userId = id("user", 9)),
  "not let in by a check": (w) => (w.t.waitlist[0].source = "homepage"),
  "number was used again too recently": (w) => w.t.waitlist.push({ ...w.t.waitlist[0], _id: id("wait", 9), joinedAt: CUTOFF + 1 }),
  "not the owner of exactly one workspace": (w) => (w.t.workspaceMembers[0].role = "editor"),
  "someone else is in the workspace": (w) => w.t.workspaceMembers.push({ ...w.t.workspaceMembers[0], _id: id("member", 9), userId: id("user", 9), role: "member" }),
  "a storage move is under way": (w) => w.t.managedStorageMigrations.push({ _id: id("move", 1), workspaceId: id("ws", 1) }),
  "a deletion is already queued": (w) => w.t.accessTakeAways.push({ _id: id("queue", 1), kind: "account", userId: id("user", 1) }),
  "has no storage, so no key to free": (w) => w.t.storageBindings.shift(),
  "storage isn't this preview's own": (w) => (w.t.storageBindings[0].bucket = `pr1571-ctx-${id("ws", 1)}`),
  "key isn't on Cloudflare's list under its exact name": (w) => (w.keys[1].name += "-old"),
  "an id has an unexpected shape": (w) => {
    for (const row of [w.t.users[0], w.t.phoneLinks[0], w.t.workspaceMembers[0]]) row[row.userId ? "userId" : "_id"] = "--help";
  },
};
for (const [reason, change] of Object.entries(REFUSALS)) {
  test(`keeps someone when: ${reason}`, () => {
    const w = world(3);
    change(w);
    if (reason === "number is on more than one account") {
      assert.deepEqual(pick(w.t, w.keys).kept, { [reason]: 1, "account is too new": 1 });
      return;
    }
    refuses(w, reason);
  });
}

test("keeps someone in every other shape of those refusals", () => {
  const cases = [
    ["has an email", (w) => w.t.signInEmails.push({ _id: id("mail", 1), userId: id("user", 1), email: "a@example.com" })],
    ["not let in by a check", (w) => (w.t.waitlist[0].status = "waiting")],
    ["not let in by a check", (w) => (w.t.waitlist[0].admittedBy = id("user", 2))],
    ["not let in by a check", (w) => w.t.waitlist.shift()],
    ["number was used again too recently", (w) => (w.t.waitlist[0]._creationTime = CUTOFF)],
    ["number was used again too recently", (w) => delete w.t.waitlist[0].joinedAt],
    ["number was used again too recently", (w) => (w.t.phoneLinks[0].linkedAt = CUTOFF)],
    ["account is too new", (w) => delete w.t.users[0]._creationTime],
    ["number and account don't match one to one", (w) => w.t.phoneLinks.push({ ...w.t.phoneLinks[0], _id: id("link", 9), phone: "+13995550142" })],
    ["not the owner of exactly one workspace", (w) => w.t.workspaceMembers.push({ ...w.t.workspaceMembers[0], _id: id("member", 9), workspaceId: id("ws", 9) })],
    ["a deletion is already queued", (w) => w.t.accessTakeAways.push({ _id: id("queue", 1), kind: "leave", workspaceIds: [id("ws", 1)] })],
    ["a deletion is already queued", (w) => w.t.managedErasures.push({ _id: id("erase", 1), workspaceId: id("ws", 1), status: "pending" })],
    ["number and account don't match one to one", (w) => (w.t.phoneLinks[0].phone = "+13995550142")],
    ["storage isn't this preview's own", (w) => w.t.storageBindings.push({ ...w.t.storageBindings[0], _id: id("binding", 9) })],
    ["key isn't on Cloudflare's list under its exact name", (w) => (w.keys[1].id = "someone-elses")],
    ["key isn't on Cloudflare's list under its exact name", (w) => (delete w.keys[1].id, delete w.t.storageBindings[0].accessKeyId)],
    ["an id has an unexpected shape", (w) => {
      const odd = "WS 1";
      w.t.workspaceMembers[0].workspaceId = w.t.storageBindings[0].workspaceId = odd;
      w.t.storageBindings[0].bucket = `pr1570-ctx-${odd}`;
      w.keys[1].name = keyName(odd);
    }],
    ["key isn't on Cloudflare's list under its exact name", (w) => w.keys.push({ ...w.keys[1], id: "twin" })],
    ...KEPT_NUMBERS.map((phone) => ["a seeded, spare or reviewer number", (w) => {
      for (const table of ["users", "phoneLinks", "waitlist"]) w.t[table][0].phone = phone;
    }]),
  ];
  for (const [reason, change] of cases) {
    const w = world(3);
    change(w);
    refuses(w, reason);
  }
});

test("a real-looking number, or no number, is never even considered", () => {
  const w = world(1);
  for (const phone of ["+12125551234", "+442071838750", undefined]) {
    w.t.users[0].phone = phone;
    assert.deepEqual(pick(w.t, w.keys), { made: 0, ready: [], kept: {}, holding: 0 });
  }
});

test("a table at the limit, an empty one, or a line that can't be read stops the run without showing the line", () => {
  const row = JSON.stringify({ _id: "x" });
  assert.equal(parseTable(`${row}\n`, "users").length, 1);
  assert.deepEqual(parseTable("", "accessTakeAways"), []);
  assert.throws(() => parseTable(Array(ROW_LIMIT).fill(row).join("\n"), "users"), /reached the read limit/);
  assert.throws(() => parseTable("", "users"), /came back empty/);
  for (const line of ["+13005550142 oops", '{"_id": "x", "big": 5n}', "[]", "null"]) {
    assert.throws(() => parseTable(line, "users"), (error) => error.message === "users: a row could not be read.");
  }
});

test("every table is read with that limit", async () => {
  const w = world(1);
  await play(w);
  assert.deepEqual(w.commands.map((args) => args[1]), TABLES);
  for (const args of w.commands) assert.equal(args[args.indexOf("--limit") + 1], String(ROW_LIMIT));
});

/** Runs that must stop before anything is written. */
const stopsFirst = async (w, message, env = REAL) => {
  const { log, error } = await play(w, env);
  assert.match(error?.message ?? "", message);
  assert.equal(sent(w, "import") + sent(w, "run"), 0);
  onlyCounts(log);
};

test("stops when #1570 is closed, on another commit, or GitHub can't say, dry run included", async () => {
  for (const [pull, message] of [
    [{ state: "closed", head: { sha: HEAD } }, /not open/],
    [{ state: "open", head: { sha: "0".repeat(40) } }, /not on the commit/],
    [{ state: "open" }, /not on the commit/],
  ]) {
    for (const env of [ENV, REAL]) {
      const w = world(1);
      w.pull = pull;
      await stopsFirst(w, message, env);
      assert.equal(w.commands.length, 0, "not even a table is read");
    }
  }
});

test("stops while any preview test is waiting or running, dry run included", async () => {
  for (const file of TEST_WORKFLOWS) {
    for (const status of UNFINISHED) {
      const w = world(1);
      w.runs[file] = [{ status: "completed" }, { status }];
      await stopsFirst(w, /waiting or running/, ENV);
    }
  }
  // No list, no total, or more than one page: it can't rule a test out.
  for (const answer of [{}, { workflow_runs: [] }, { total_count: 101, workflow_runs: [{ path: "x" }] }]) {
    const w = world(1);
    w.hooks.runs = answer;
    await stopsFirst(w, /could not check/);
  }
  // A count that is briefly off is asked for again.
  const w = world(1);
  w.hooks.runs = { total_count: 1, workflow_runs: [] };
  w.hooks.wait = () => delete w.hooks.runs;
  assert.equal((await play(w)).error, null);
});

test("GitHub's list and total may disagree for a while on a busy night; if they never agree, the run stops", async () => {
  const reads = (w) => w.requests.filter(({ url }) => url.includes("status=in_progress")).length;
  const busy = world(1);
  let waits = 0;
  busy.hooks.runs = { total_count: 1, workflow_runs: [] };
  busy.hooks.wait = () => (waits += 1) === RUN_RETRIES && delete busy.hooks.runs;
  assert.equal((await play(busy)).error, null, "agreeing on the last try is enough");
  assert.equal(waits, RUN_RETRIES);

  const never = world(1);
  never.hooks.runs = { total_count: 1, workflow_runs: [] };
  await stopsFirst(never, /could not check/);
  assert.equal(reads(never), RUN_RETRIES + 1);

  // A test that shows up once they agree still stops it.
  const late = world(1);
  late.hooks.runs = { total_count: 1, workflow_runs: [] };
  late.hooks.wait = () => {
    delete late.hooks.runs;
    late.runs["day-two-preview.yml"] = [{ status: "in_progress" }];
  };
  await stopsFirst(late, /day-two-preview.yml is waiting or running/);
});

test("a test shown in a list that is still short stops the run at once, without waiting for the total to agree", async () => {
  const w = world(1);
  w.hooks.runs = { total_count: 2, workflow_runs: [{ status: "queued", path: ".github/workflows/day-two-preview.yml" }] };
  w.hooks.wait = () => assert.fail("nothing to wait for");
  await stopsFirst(w, /day-two-preview.yml is waiting or running/);
});

test("GitHub not answering about running tests stops the run with nobody queued", async () => {
  const w = world(1);
  w.hooks.githubDown = true;
  await stopsFirst(w, /could not check/);
});

test("the tries are shared by a whole check, so one busy check can't run on for many minutes", async () => {
  const w = world(1);
  let waits = 0;
  // Every question needs a few tries: each on its own is fine, all together are too many.
  let wrong = 0;
  w.hooks.asked = () => {
    wrong = (wrong + 1) % 6;
    w.hooks.runs = wrong === 0 ? undefined : { total_count: 1, workflow_runs: [] };
  };
  w.hooks.wait = () => (waits += 1);
  await stopsFirst(w, /could not check/);
  assert.equal(waits, RUN_RETRIES);
});

test("a test that leaves the queue just before the last look at it is seen running", async () => {
  const w = world(1);
  let queuedAsked = 0;
  w.hooks.asked = (_, status) => {
    if (status === "queued" && (queuedAsked += 1) === 2) w.runs["text-signup-preview.yml"] = [{ status: "in_progress" }];
  };
  await stopsFirst(w, /text-signup-preview.yml is waiting or running/);
  assert.equal(w.commands.length, 0);
});

test("#1570 closed or changed while the lists settled stops the run", async () => {
  for (const [pull, message] of [[{ state: "closed", head: { sha: HEAD } }, /not open/], [{ state: "open", head: { sha: "new" } }, /not on the commit/]]) {
    const w = world(1);
    w.hooks.asked = () => (w.pull = pull);
    await stopsFirst(w, message);
    assert.equal(w.commands.length, 0);
  }
});

test("a run that has gone on for an hour starts nobody else, and finishes the one it is on", async () => {
  const w = world(3);
  let at = 1;
  w.hooks.clock = () => at;
  w.hooks.takeAway = (_, row) => {
    takeAway(w, row);
    at += START_WITHIN_MS + 1;
  };
  const { log, error } = await play(w, { ...REAL, PEOPLE: "3" });
  assert.match(error.message, /too long to start another person/);
  assert.match(log, /deleted and checked: 1 of 3\nfinished: 1 of 3/);
  assert.equal(sent(w, "import"), 1);
});

test("a test that joins the queue after queued runs were asked for, and is still queued at the end, stops the run", async () => {
  const w = world(1);
  let queuedAsked = false;
  w.hooks.asked = (_, status) => {
    if (status === "in_progress" && queuedAsked) w.runs["text-signup-preview.yml"] = [{ status: "queued" }];
    queuedAsked ||= status === "queued";
  };
  await stopsFirst(w, /text-signup-preview.yml is waiting or running/);
  assert.equal(w.commands.length, 0, "caught by the first check, before a table is read");
});

test("stops while #1570 itself is being built or deployed; another branch's build doesn't matter", async () => {
  for (const [file, run] of [
    ["preview-build.yml", { head_branch: BRANCH }],
    ["deploy-preview.yml", { head_branch: "main", display_title: `Preview: ${BRANCH} ${HEAD}` }],
  ]) {
    const w = world(1);
    w.runs[file] = [{ status: "in_progress", ...run }];
    await stopsFirst(w, /waiting or running/);
  }
  const w = world(1);
  w.runs["deploy-preview.yml"] = [{ status: "in_progress", head_branch: "main", display_title: `Preview: other ${HEAD}` }];
  assert.equal((await play(w)).error, null);
});

test("a test that starts, or a commit that lands, between two people stops the batch there", async () => {
  for (const change of [(w) => (w.runs["day-two-preview.yml"] = [{ status: "queued" }]), (w) => (w.pull = { state: "open", head: { sha: "new" } })]) {
    const w = world(3);
    w.hooks.takeAway = (world_, rowId) => {
      takeAway(world_, rowId);
      change(world_);
    };
    const { log, error } = await play(w, { ...REAL, PEOPLE: "3" });
    assert.ok(error);
    assert.match(log, /finished: 1 of 3/);
    assert.equal(sent(w, "import"), 1);
  }
});

test("a real run won't start on top of a deletion that is queued or unfinished", async () => {
  const queued = world(3);
  queued.t.accessTakeAways.push({ _id: id("queue", 9), kind: "account", userId: id("user", 3) });
  await stopsFirst(queued, /still queued/);
  for (const status of ["pending", "refused"]) {
    const erasing = world(3);
    erasing.t.managedErasures.push({ _id: id("erase", 9), workspaceId: id("ws", 99), status });
    await stopsFirst(erasing, /has not finished/);
  }
});

test("someone who changed after they were picked is not queued", async () => {
  const w = world(1);
  let reads = 0;
  w.hooks.data = (_, table) => {
    if (table === "waitlist" && (reads += 1) === 2) w.t.waitlist[0].joinedAt = CUTOFF;
  };
  await stopsFirst(w, /changed since they were picked/);
});

test("a test that starts while the person is read again stops the run before anything is queued", async () => {
  const w = world(1);
  let reads = 0;
  w.hooks.data = (_, table) => {
    if (table === TABLES.at(-1) && (reads += 1) === 2) w.runs["text-signup-preview.yml"] = [{ status: "queued" }];
  };
  await stopsFirst(w, /waiting or running/);
});

test("a queued row that doesn't read back as written is not started", async () => {
  for (const spoil of [
    (rows) => (rows[0].kind = "workspace"),
    (rows) => (rows[0].userId = id("user", 2)),
    (rows) => (rows[0].workspaceId = id("ws", 1)),
    (rows) => rows.push({ ...rows[0], _id: id("queue", 9) }),
    (rows) => (rows[0]._id = "--help"),
    (rows) => rows.pop(),
  ]) {
    const w = world(2);
    w.hooks.queued = () => spoil(w.t.accessTakeAways);
    const { error, log } = await play(w, REAL);
    assert.match(error.message, /did not read back/);
    assert.equal(sent(w, "run"), 0);
    onlyCounts(log);
  }
});

/** What can go wrong after the deletion starts. Each stops the batch, with one row ever queued. */
const AFTER = [
  [/still queued/, () => {}],
  [/account is still there/, (w) => (w.t.accessTakeAways = [])],
  [/Another account went missing/, (w, row) => (takeAway(w, row), w.t.users.shift())],
  [/still connected/, (w, row) => (takeAway(w, row), w.t.storageBindings.push({ _id: "b", workspaceId: id("ws", 1) }))],
  [/not queued for deletion/, (w, row) => (takeAway(w, row), (w.t.managedErasures = []))],
  [/not queued for deletion/, (w, row) => (takeAway(w, row), (w.t.managedErasures[0].bucket = "another"))],
  [/without saying it revoked the key/, (w, row) => (takeAway(w, row), (w.t.managedErasures[0].token = "not_for_bucket"))],
  [/without saying it revoked the key/, (w, row) => (takeAway(w, row), (w.t.managedErasures[0].status = "refused"))],
  [/did not finish in time/, (w, row) => (takeAway(w, row), (w.t.managedErasures[0].status = "pending"))],
  [/still on Cloudflare's list/, (w, row) => (takeAway(w, row), w.keys.push({ id: "key1", name: "renamed" }))],
  [/Another of this preview's keys/, (w, row) => (takeAway(w, row), (w.keys = w.keys.filter((k) => k.id !== "key3")))],
];
for (const [message, hook] of AFTER) {
  test(`after a deletion, stops on ${message.source}`, async () => {
    const w = world(3);
    w.hooks.takeAway = hook;
    const { log, error } = await play(w, { ...REAL, PEOPLE: "3" });
    assert.match(error.message, message);
    assert.equal(sent(w, "import"), 1, "no second row");
    assert.match(log, /finished: 0 of 3/);
    onlyCounts(log);
  });
}

test("a key that slips between two pages is looked for again, and one on two pages counts once", async () => {
  const w = world(3);
  let slipped = null;
  w.hooks.takeAway = (_, row) => {
    takeAway(w, row);
    slipped = w.keys.pop();
  };
  w.hooks.wait = () => slipped && w.keys.push(slipped);
  assert.equal((await play(w, REAL)).error, null);
  const twice = world(1);
  twice.keys.push(twice.keys[1]);
  assert.match((await play(twice)).log, /can be deleted, each freeing one key: 1\n[\s\S]*whole Cloudflare account: 2\n/);
});

test("a sign-out queued by someone else meanwhile neither stops the deletion nor hides that it finished", async () => {
  const w = world(2);
  w.hooks.queued = () => w.t.accessTakeAways.push({ _id: id("signout", 1), kind: "signout", userId: id("user", 2), at: 1, attempt: 0 });
  assert.equal((await play(w, REAL)).error, null);
  assert.deepEqual(w.t.accessTakeAways.map((row) => row.kind), ["signout"]);
});

test("a freed key that lingers on the list for a moment is asked about again", async () => {
  const w = world(2);
  w.hooks.takeAway = (_, row) => {
    const before = w.keys;
    takeAway(w, row);
    w.keys = before;
  };
  w.hooks.wait = () => (w.keys = w.keys.filter((key) => key.id !== "key1"));
  assert.equal((await play(w, REAL)).error, null);
});

test("running tests are asked for first and last, so one that starts or goes back to waiting in between is seen", async () => {
  const w = world(1);
  await play(w);
  const asked = w.requests.map(({ url }) => new URL(url).searchParams.get("status")).filter(Boolean);
  assert.deepEqual(asked, ["in_progress", "requested", "pending", "waiting", "queued", "in_progress", "queued", "in_progress"]);
});

test("waits for the storage deletion, then checks the key", async () => {
  const w = world(2);
  w.hooks.takeAway = (_, row) => {
    takeAway(w, row);
    Object.assign(w.t.managedErasures[0], { status: "pending", token: "pending" });
  };
  w.hooks.wait = () => Object.assign(w.t.managedErasures[0], { status: "done", token: "revoked" });
  assert.equal((await play(w, REAL)).error, null);
});

test("Cloudflare is only ever sent reads of its key list, through a whole batch", async () => {
  const w = world(60);
  assert.equal((await play(w, { ...REAL, PEOPLE: "2" })).error, null);
  const cloudflare = w.requests.filter(({ url }) => !url.startsWith("https://api.github.com/"));
  assert.ok(cloudflare.length >= 10, "two pages, five times");
  for (const { url, method, body } of cloudflare) {
    assert.equal(method, "GET");
    assert.equal(body, undefined);
    assert.match(url, new RegExp(`^https://api\\.cloudflare\\.com/client/v4/accounts/${ACCOUNT}/tokens\\?per_page=50&page=\\d+$`));
  }
  assert.ok(w.requests.every(({ method }) => method === "GET"), "GitHub is only read too");
});

test("a write to Cloudflare, or a read of anything but the key list, is refused before it is sent", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => ({ success: true, result: [] }) };
  };
  const api = cloudflareApi("r2-secret", { fetchImpl: keyListFetch(ENV, fetchImpl) });
  const list = `/accounts/${ACCOUNT}/tokens?per_page=50&page=1`;
  for (const [method, path] of [["DELETE", `/accounts/${ACCOUNT}/tokens/key1`], ["DELETE", list], ["POST", list], ["PUT", list], ["GET", `/accounts/${ACCOUNT}/r2/buckets`], ["GET", list.replace(ACCOUNT, "another")]]) {
    await assert.rejects(api.request(method, path), /only the list of keys may be read/);
  }
  assert.equal(calls, 0);
  await api.request("GET", list);
  assert.equal(calls, 1);
});

test("the script never imports or names a call that revokes a key", () => {
  const source = readFileSync(new URL("./preview-people-cleanup.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /revokePreviewTokens|deletePreview|emptyAndDeleteBucket|"DELETE"|"POST"|"PUT"|accessTakeAway:finish/);
});

test("a key list that is missing, refused or empty stops the run; it never reads as every key gone", async () => {
  for (const answer of [
    [{ success: false }, 404],
    [{ success: false, errors: [{ message: `no access to ${ACCOUNT}` }] }, 403],
    [{ success: true, result: [] }],
  ]) {
    const w = world(1);
    w.hooks.cloudflare = () => answer;
    await stopsFirst(w, /^Cloudflare: could not read the list of keys\.$/);
  }
  const long = world(60);
  long.hooks.cloudflare = () => (long.requests.at(-1).url.endsWith("page=2") ? [{ success: false }, 404] : [{ success: true, result: long.keys.slice(0, 50) }]);
  await stopsFirst(long, /^Cloudflare: could not read/);
  await assert.rejects(keyReader(ENV, { fetchImpl: async () => { throw new Error(ACCOUNT); } })(), /^Error: Cloudflare: could not read/);
});

test("the Cloudflare and GitHub keys never reach a deployment command", async () => {
  const w = world(2);
  assert.equal((await play(w, REAL)).error, null);
  for (const env of w.childEnvs) {
    assert.equal(env.CONVEX_DEPLOY_KEY, ENV.CONVEX_DEPLOY_KEY);
    assert.doesNotMatch(JSON.stringify(env), /r2-secret|gh-secret/);
  }
});

test("an unexpected failure prints a fixed sentence, never its own words", async () => {
  assert.equal(failureLine(new Error(`user0001 +13005550142 ${ACCOUNT}`)), "Stopped: something unexpected failed. The details aren't printed because this log is public.");
  const w = world(1);
  w.hooks.data = () => {
    throw new TypeError(`cannot read ${id("user", 1)}`);
  };
  onlyCounts((await play(w, REAL)).log);
});

test("the workflow: by hand from main, dry run and one person by default, #1570 not an input, keys on one step", () => {
  const text = readFileSync(new URL("../.github/workflows/preview-people-cleanup.yml", import.meta.url), "utf8");
  const code = text.replace(/^\s*#.*$/gm, "");
  const [, on] = /\non:\n([\s\S]*?)\npermissions:/.exec(code);
  assert.deepEqual([...on.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]), ["workflow_dispatch"]);
  assert.deepEqual([...on.matchAll(/^ {6}(\w+):/gm)].map((m) => m[1]), ["delete_people", "people"]);
  assert.match(on, /delete_people:\n.*\n\s+type: boolean\n\s+default: false\n/);
  assert.match(on, /people:\n.*\n\s+type: string\n\s+default: "1"\n/);
  assert.match(code, /if: \$\{\{ false && \(github\.ref == 'refs\/heads\/main' && github\.event_name == 'workflow_dispatch'\) \}\}\n/);
  assert.match(code, /environment: preview\n/);
  assert.doesNotMatch(code, /: write/);
  const steps = code.split(/\n {6}- /);
  const last = steps.pop();
  assert.doesNotMatch(steps.join("\n"), /secrets\.|github\.token/);
  assert.match(last, /PREVIEW_R2_API_TOKEN: \$\{\{ secrets\./);
  assert.match(last, /\n {8}run: node scripts\/preview-people-cleanup\.mjs\s*$/);
});

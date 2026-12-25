/**
 * The red-main mail's door (`src/redMain/door.js`, docs/decisions/testing/red-main-mail.md) over real workspace objects:
 * the real org chart, bot cards, mailboxes and editing history. GitHub's tokens are signed here with a made-up key, and
 * its API is faked. Invented people and bots only.
 *
 * The workspace `team`: pos-6 (DevOps lead) and pos-19 are bots, pos-3 is a person, pos-26 is empty.
 *
 * Sabotage record (temporary local edits, reverted) is in the pull request.
 */

import { createHash, KeyObject } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";

import mail from "../../../packages/shared/src/mail.cjs";
import { actWorld } from "./mailActWorld.mjs";
import { arm, dataObject } from "./dataSyncWorld.mjs";
import { usageWorld } from "./dataSyncUsageWorld.mjs";
import { memoryBucket } from "./store/fixtures.mjs";
import { R2Store } from "../src/store/r2.js";
import { route } from "../src/http/route.js";
import { handleRedMain, RED_MAIN_AUDIENCE, RED_MAIN_PATH, RED_MAIN_WORKFLOW, SWITCH_NOTE } from "../src/redMain/door.js";
import { BRANCH_POSITIONS, DEVOPS_LEAD, KINDS, MAX_SUSPECTS, noticeText, positionOfBranch, readNotice } from "../src/redMain/notice.js";
import { CLAIM_MS, redMainIndex } from "../src/workspaceStore/redMainIndex.js";
import { githubKeys, KeysUnread, WORKFLOWS } from "../src/search/testSet/oidc.js";

const REPO = "Supa-Media/context";
const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const LEAD_BOX = "bots/nora/basher/mail/red-main.md";
const TEX_BOX = "bots/nora/worker/mail/red-main.md";
const START = Date.parse("2026-12-25T06:00:00Z");

const pair = async () => await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const good = await pair();
const other = await pair();
const keys = async () => [{ ...(await crypto.subtle.exportKey("jwk", good.publicKey)), kid: "k1" }];
const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const pem = KeyObject.from(good.privateKey).export({ type: "pkcs8", format: "pem" });

const card = (name, bot) => `---\nholder: ${name}\nkind: agent\nbot: ${bot}\nbelongs_to: "@nora"\nreach: webhook\n---\n\n# ${name}\n`;
const seat = (pos, kind, actor) => `---\nkind: ${kind}\npos: ${pos}\n${actor ? `actor: ${actor}\n` : ""}title: Seat ${pos}\n---\n\n# Seat ${pos}\n`;

/** GitHub's API: the App's token, and each commit's pull requests by its branch. */
function github({ [A]: a = "tex-worker/one", [B]: b = "claude/two", [C]: c = "linus/three", down = false } = {}) {
  const branches = { [A]: a, [B]: b, [C]: c };
  const asked = [];
  const fetcher = async (url, init = {}) => {
    asked.push({ url: String(url), body: init.body ?? null });
    if (String(url).endsWith("/access_tokens")) return Response.json({ token: "ghs_test", repositories: [{ full_name: REPO }] }, { status: 201 });
    if (down) return Response.json({ message: "down" }, { status: 502 });
    const sha = /commits\/([0-9a-f]{40})\/pulls$/.exec(String(url))?.[1];
    const number = { [A]: 101, [B]: 102, [C]: 103 }[sha];
    if (!number) return Response.json([]);
    return Response.json([{ number, title: "TITLE-MUST-NOT-LEAK", merged_at: "2026-12-25T05:00:00Z", merge_commit_sha: sha, base: { ref: "main" }, head: { ref: branches[sha], sha, repo: { full_name: REPO } } }]);
  };
  return { fetcher, asked };
}

async function world({ hub = github(), armed = true, settings = {} } = {}) {
  const w = await actWorld({
    settings: { CONTEXT_RED_MAIN_MAIL: "on", BOT_GITHUB_APP_ID: "1", BOT_GITHUB_INSTALLATION_ID: "2", BOT_GITHUB_APP_KEY: pem, BOT_GITHUB_WORKSPACES: createHash("sha256").update("wTeam").digest("hex"), ...settings },
  });
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  await w.put("bots/nora/basher/about.md", card("Basher", "basher"));
  await w.put("bots/nora/worker/about.md", card("Worker", "worker"));
  await w.put("organization/positions/devops/about.md", seat(6, "bot", "basher"));
  await w.put("organization/positions/tex/about.md", seat(19, "bot", "worker"));
  // The shared world's pos-3 is a bot's; here a person holds it.
  await w.team.objects.put(`notes/${w.idAt("organization/positions/reviewer/about.md")}.md`, seat(3, "human", "unora"));
  await w.put("organization/positions/empty/about.md", seat(26, "bot", ""));
  const index = redMainIndex(w.env);
  if (armed) await index.arm({ workspaceId: "wTeam", userId: "unora" });
  const clock = { now: START };
  const bucket = memoryBucket();
  let tokens = 0;
  const token = async (over = {}, { signer = good } = {}) => {
    const s = Math.floor(clock.now / 1000);
    const claims = { iss: "https://token.actions.githubusercontent.com", aud: RED_MAIN_AUDIENCE, exp: s + 300, iat: s, jti: `t-${(tokens += 1)}`, repository: REPO, ref: "refs/heads/main", job_workflow_ref: RED_MAIN_WORKFLOW, event_name: "workflow_run", run_id: "77", ...over };
    const head = `${b64({ alg: "RS256", kid: "k1" })}.${b64(claims)}`;
    return `Bearer ${head}.${Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signer.privateKey, new TextEncoder().encode(head))).toString("base64url")}`;
  };
  const post = async (body, auth, { method = "POST", signing = keys, env = w.env } = {}) => {
    const request = new Request(`https://gateway.test${RED_MAIN_PATH}`, { method, headers: auth ? { authorization: auth } : {}, ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) });
    const response = await handleRedMain(request, env, { keys: signing, fetcher: hub.fetcher, now: () => clock.now, openStore: () => new R2Store(bucket) });
    return { status: response.status, ...(await response.json()) };
  };
  const all = () => [LEAD_BOX, TEX_BOX].flatMap((path) => w.lines(path));
  return { ...w, index, clock, token, post, all, hub };
}

const RED = { kind: "red", run: "5001", green: "5000", suspects: [A] };
const DRILL = { event_name: "workflow_dispatch" };

test("a red main asks the bot that merged, once, from the red-main sender", async () => {
  const w = await world();
  assert.deepEqual(await w.post(RED, await w.token()), { status: 200, sent: 1 });
  const [line, ...rest] = w.lines(TEX_BOX);
  assert.equal(rest.length, 0);
  assert.equal(line.from, "red-main");
  assert.equal(line.to, "worker");
  assert.equal(line.mailKind, "ask", "an ask waits in the bot's inbox and wakes it");
  assert.match(line.text, /You merged \[context#101\]\(https:\/\/github\.com\/Supa-Media\/context\/pull\/101\)/);
  assert.match(line.text, /actions\/runs\/5001/);
  assert.match(line.text, /actions\/runs\/5000/);
  assert.match(line.text, /30 minutes/);
  assert.equal(w.team.areaRoutines.inbox.list("worker", () => true).length, 1, "it waits in the bot's inbox");
  assert.equal(w.lines(LEAD_BOX).length, 0, "the DevOps lead has nothing to do yet");
});

test("a merge no listed bot made goes to the DevOps lead, who is told so; the bot that is known is still asked", async () => {
  const w = await world();
  assert.equal((await w.post({ ...RED, suspects: [A, B] }, await w.token())).sent, 2);
  assert.match(w.lines(TEX_BOX)[0].text, /You merged \[context#101\]/);
  assert.match(w.lines(LEAD_BOX)[0].text, /can't tell which bot merged \[context#102\]/);
});

test("with GitHub away, or no suspects, the DevOps lead is told", async () => {
  const away = await world({ hub: github({ down: true }) });
  assert.equal((await away.post(RED, await away.token())).sent, 1);
  assert.match(away.lines(LEAD_BOX)[0].text, /can't tell which bot merged \[aaaaaaa\]/);
  const none = await world();
  assert.equal((await none.post({ ...RED, green: null, suspects: [] }, await none.token())).sent, 1);
  assert.match(none.lines(LEAD_BOX)[0].text, /can't tell which merge broke it/);
});

test("still red after 30 minutes: the DevOps lead alone, with the red run, the last green run and the suspects", async () => {
  const w = await world();
  await w.post(RED, await w.token());
  assert.deepEqual(await w.post({ ...RED, kind: "still-red" }, await w.token()), { status: 200, sent: 1 });
  const [line] = w.lines(LEAD_BOX);
  assert.match(line.text, /still red, 30 minutes after/);
  for (const part of [/runs\/5001/, /runs\/5000/, /context#101/]) assert.match(line.text, part);
  assert.equal(w.lines(TEX_BOX).length, 1);
});

// ---- Torvalds's condition 5, one refusal each. Nothing is sent, and nothing is remembered that would stop a real one.

async function refused(w, body, auth, status, words) {
  const answer = await w.post(body, auth);
  assert.equal(answer.status, status, JSON.stringify(answer));
  assert.match(answer.error, words);
  assert.equal(w.all().length, 0, "nothing was sent");
}

test("refused: a branch ref", async () => {
  const w = await world();
  await refused(w, RED, await w.token({ ref: "refs/heads/evil", job_workflow_ref: RED_MAIN_WORKFLOW.replace("main", "evil").replace(/@refs.*/, "@refs/heads/evil") }), 401, /only .*revert-red-main\.yml@refs\/heads\/main/);
  await refused(w, RED, await w.token({ ref: "refs/heads/evil" }), 401, /only /);
  await refused(w, RED, await w.token({ job_workflow_ref: RED_MAIN_WORKFLOW.replace("refs/heads/main", "refs/heads/evil") }), 401, /only /);
  await refused(w, RED, await w.token({ ref: "refs/pull/9/merge" }), 401, /only /);
  assert.equal((await w.post(RED, await w.token())).sent, 1, "the real one still goes");
});

test("refused: another workflow, or another repository", async () => {
  const w = await world();
  await refused(w, RED, await w.token({ job_workflow_ref: WORKFLOWS["search-run"] }), 401, /only /);
  await refused(w, RED, await w.token({ repository: "someone/context" }), 401, /not this repository/);
});

test("refused: a wrong audience, the Test Set's included", async () => {
  const w = await world();
  await refused(w, RED, await w.token({ aud: "context-tex-eval" }), 401, /not meant for this door/);
  await refused(w, RED, await w.token({ aud: undefined }), 401, /not meant for this door/);
});

test("refused: an expired token", async () => {
  const w = await world();
  const auth = await w.token();
  w.clock.now += 301_000;
  await refused(w, RED, auth, 401, /expired/);
});

test("refused: a signature GitHub didn't make, another issuer, no token", async () => {
  const w = await world();
  await refused(w, RED, await w.token({}, { signer: other }), 401, /signature/);
  await refused(w, RED, await w.token({ iss: "https://example.com" }), 401, /not issued by GitHub/);
  await refused(w, RED, undefined, 401, /no token/);
  await refused(w, RED, await w.token({ jti: undefined }), 401, /no id/);
});

test("refused: a replay, of the token or of the notice", async () => {
  const w = await world();
  const auth = await w.token();
  assert.equal((await w.post(RED, auth)).sent, 1);
  assert.deepEqual(await w.post({ ...RED, run: "5002" }, auth), { status: 401, error: "this token was used already" });
  assert.deepEqual(await w.post(RED, await w.token()), { status: 200, sent: 0, already: true });
  assert.deepEqual(await w.post({ ...RED, suspects: [B] }, await w.token()), { status: 200, sent: 0, already: true }, "other suspects do not make it a new notice");
  assert.equal(w.all().length, 1);
});

test("refused: two at once send one", async () => {
  const w = await world();
  const answers = await Promise.all([w.post(RED, await w.token()), w.post(RED, await w.token())]);
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 503], "the other is asked to come back, in case this one dies");
  assert.deepEqual(await w.post(RED, await w.token()), { status: 200, sent: 0, already: true });
  assert.equal(w.all().length, 1);
});

test("refused: a person as recipient, whether the caller names one or a person holds the position", async () => {
  const w = await world({ hub: github({ [A]: "torvalds/one" }) });
  for (const extra of [{ to: "unora" }, { recipient: "@nora" }, { position: "pos-3" }, { path: "bots/nora/mail/x.md" }, { text: "Hello" }]) await refused(w, { ...RED, ...extra }, await w.token(), 400, /only a kind, a run, a green run and suspects/);
  assert.equal((await w.post(RED, await w.token())).sent, 1);
  assert.equal(w.lines(TEX_BOX).length, 0);
  const [line] = w.lines(LEAD_BOX);
  assert.equal(line.to, "basher", "a position a person holds is never written to: the DevOps lead is told");
  assert.match(line.text, /couldn't write to the bot that merged \[context#101\]/);
});

test("a card as the org chart really writes one, position and bot link and all, reaches the same mailbox", async () => {
  // Production's two settings for reading them.
  const w = await world({ settings: { CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_ACTOR_LINKS: "on" } });
  const real = (pos, title, bot) => `---\nid: x-${pos}\npos: pos-${pos}\ntitle: ${title}\nkind: bot\nholder: "${title}"\nactor: "[[bots/nora/${bot}/about]]"\nreports_to: company-lead\n---\n\n# ${title}\n`;
  for (const [folder, pos, bot] of [["devops", 6, "basher"], ["tex", 19, "worker"]]) await w.team.objects.put(`notes/${w.idAt(`organization/positions/${folder}/about.md`)}.md`, real(pos, folder, bot));
  assert.deepEqual(await w.post({ ...RED, suspects: [A, B] }, await w.token()), { status: 200, sent: 2 });
  assert.deepEqual([w.lines(TEX_BOX)[0].to, w.lines(LEAD_BOX)[0].to], ["worker", "basher"]);
  assert.equal(w.team.areaRoutines.inbox.list("worker", () => true).length, 1);
});

test("a bot in two positions hears of all its merges, in one notice", async () => {
  const w = await world();
  await w.team.objects.put(`notes/${w.idAt("organization/positions/empty/about.md")}.md`, seat(26, "bot", "basher"));
  assert.deepEqual(await w.post({ ...RED, suspects: [A, B, C] }, await w.token()), { status: 200, sent: 2 });
  const [line, ...rest] = w.lines(LEAD_BOX);
  assert.equal(rest.length, 0);
  assert.match(line.text, /You merged \[context#103\]/);
  assert.match(line.text, /can't tell which bot merged \[context#102\]/);
  await w.team.objects.put(`notes/${w.idAt("organization/positions/empty/about.md")}.md`, seat(26, "bot", "worker"));
  assert.equal((await w.post({ ...RED, run: "5003", suspects: [A, C] }, await w.token())).sent, 1);
  assert.match(w.lines(TEX_BOX).at(-1).text, /You merged \[context#101\]\S+, \[context#103\]/);
});

test("an empty position goes to the DevOps lead too", async () => {
  const w = await world();
  assert.equal((await w.post({ ...RED, suspects: [C] }, await w.token())).sent, 1);
  assert.match(w.lines(LEAD_BOX)[0].text, /couldn't write to the bot that merged \[context#103\]/);
});

test("refused: anything but run ids, 40-hex commit ids and a known kind", () => {
  for (const bad of [null, [], "red", { ...RED, kind: "hello" }, { ...RED, kind: "constructor" }, { ...RED, run: 5001 }, { ...RED, run: "5001/../x" }, { ...RED, green: "last" }, { ...RED, suspects: A }, { ...RED, suspects: ["abc1234"] }, { ...RED, suspects: [A.toUpperCase()] }, { ...RED, suspects: Array(21).fill(A) }, { ...RED, suspects: [`${A}\n`] }]) assert.ok(readNotice(bad).problem, JSON.stringify(bad));
  assert.deepEqual(readNotice({ ...RED, suspects: [A, A] }).suspects, [A]);
});

test("a run started by hand can only send a test, and a test says so", async () => {
  const w = await world();
  const byHand = await w.post(RED, await w.token(DRILL));
  assert.equal(byHand.status, 403);
  assert.equal((await w.post({ ...RED, kind: "drill-red" }, await w.token())).status, 403);
  assert.equal(w.all().length, 0);
  assert.equal((await w.post({ ...RED, kind: "drill-red" }, await w.token(DRILL))).sent, 1);
  assert.equal((await w.post({ ...RED, kind: "drill-still-red" }, await w.token(DRILL))).sent, 1);
  assert.match(w.lines(TEX_BOX)[0].text, /This is a test of the red-main mail\. Main is not red\./);
  assert.match(w.lines(LEAD_BOX)[0].text, /This is a test of the red-main mail\. Main is not red\./);
});

test("the off switch is a line in a team note, read on every call: no merge, no deploy, and a stopped notice can go later", async () => {
  const w = await world();
  await w.put(SWITCH_NOTE, "---\nmail: off\n---\n\n# Mail about a red main\n");
  assert.deepEqual(await w.post(RED, await w.token()), { status: 200, sent: 0, off: true });
  assert.equal(w.all().length, 0);
  const key = `notes/${w.idAt(SWITCH_NOTE)}.md`;
  for (const off of ["off # until Monday", "Off", '"off"']) {
    await w.team.objects.put(key, `---\nmail: ${off}\n---\n\n# Mail about a red main\n`);
    assert.equal((await w.post(RED, await w.token())).off, true, off);
  }
  await w.team.objects.put(key, "---\nmail: on\n---\n\n# Mail about a red main\n");
  assert.equal((await w.post(RED, await w.token())).sent, 1);
});

test("the most suspects a notice may have fits in a mail, for every kind, placed or not", async () => {
  const many = Array.from({ length: MAX_SUSPECTS }, (_, i) => (i + 1).toString(16).padStart(40, "f"));
  for (const [kind, { event }] of Object.entries(KINDS)) {
    const w = await world();
    assert.deepEqual(await w.post({ kind, run: "9".repeat(20), green: "9".repeat(20), suspects: many }, await w.token({ event_name: event })), { status: 200, sent: 1 }, kind);
    const [{ text }] = w.lines(LEAD_BOX);
    for (const sha of many) assert.ok(text.includes(`/commit/${sha})`), `${kind} links every merge`);
  }
  // A missed bot's merges beside unplaced ones, with long pull request numbers.
  const merges = many.map((sha, i) => ({ sha, pr: i % 2 ? 1_000_000 + i : null, position: i % 2 ? "pos-26" : null }));
  for (const kind of Object.keys(KINDS)) assert.ok(noticeText({ kind, run: "9".repeat(20), green: "9".repeat(20), merges, position: DEVOPS_LEAD, missed: ["pos-26"] }).length < 3_800, kind);
});

test("no title, branch or other words from GitHub reach a note", async () => {
  const w = await world({ hub: github({ [B]: "claude/WORDS-MUST-NOT-LEAK" }) });
  await w.post({ ...RED, suspects: [A, B] }, await w.token());
  for (const path of [TEX_BOX, LEAD_BOX]) assert.doesNotMatch(w.textAt(path), /MUST-NOT-LEAK/);
});

test("GitHub is read with a token that can only read, for this repository alone", async () => {
  const w = await world();
  await w.post(RED, await w.token());
  const minted = JSON.parse(w.hub.asked.find((each) => each.url.endsWith("/access_tokens")).body);
  assert.deepEqual(minted, { permissions: { metadata: "read", contents: "read", pull_requests: "read" }, repositories: ["context"] });
});

test("a workspace the bots' GitHub App isn't for: GitHub is never asked, and the DevOps lead is told", async () => {
  const w = await world({ settings: { BOT_GITHUB_WORKSPACES: createHash("sha256").update("wOther").digest("hex") } });
  assert.deepEqual(await w.post(RED, await w.token()), { status: 200, sent: 1 });
  assert.equal(w.hub.asked.length, 0);
  assert.match(w.lines(LEAD_BOX)[0].text, /can't tell which bot merged \[aaaaaaa\]/);
});

test("nothing sent is not remembered as sent: a try that reached nobody can be made again", async () => {
  const w = await world();
  await w.team.objects.put(`notes/${w.idAt("organization/positions/devops/about.md")}.md`, seat(6, "human", "unora"));
  const failed = await w.post({ ...RED, kind: "still-red" }, await w.token());
  assert.equal(failed.status, 503);
  await w.team.objects.put(`notes/${w.idAt("organization/positions/devops/about.md")}.md`, seat(6, "bot", "basher"));
  assert.equal((await w.post({ ...RED, kind: "still-red" }, await w.token())).sent, 1);
});

/** The world's gateway with one call to an object failing: `fails(op, fields)` says which. */
function failing(env, fails) {
  const space = env.WORKSPACE_STORE;
  const wrap = (stub) =>
    new Proxy(stub, {
      get: (target, name) =>
        name !== "fetch"
          ? Reflect.get(target, name)
          : async (...args) => {
              const request = new Request(...args);
              if (await fails(request.clone())) throw new Error("the object went away");
              return await target.fetch(request);
            },
    });
  return { ...env, WORKSPACE_STORE: new Proxy(space, { get: (target, name) => (name === "get" ? (...args) => wrap(target.get(...args)) : typeof target[name] === "function" ? target[name].bind(target) : target[name]) }) };
}

test("a try that died after its claim: the next ones are told to come back, and one takes it over", async () => {
  const w = await world();
  assert.equal(await w.index.claim({ run: RED.run, kind: "red", now: START }), "yours");
  w.clock.now += 15_000;
  assert.equal((await w.post(RED, await w.token())).status, 503, "not told it was sent: nobody was");
  assert.equal(w.all().length, 0);
  w.clock.now = START + 225_000;
  assert.deepEqual(await w.post(RED, await w.token()), { status: 200, sent: 1 });
});

test("GitHub's keys can't be read: come back later, not a refusal", async () => {
  const w = await world();
  const signing = async () => {
    throw new KeysUnread("GitHub's signing keys could not be read");
  };
  const answer = await w.post(RED, await w.token(), { signing });
  assert.equal(answer.status, 503);
  assert.match(answer.error, /keys could not be read; nothing was sent/);
  assert.equal((await w.post(RED, await w.token())).sent, 1);
});

test("a key list that is down, broken or empty is not kept, and is not a refusal", async (t) => {
  const answers = [() => Promise.reject(new Error("no route")), () => new Response("busy", { status: 503 }), () => new Response("<html>"), () => Response.json({ keys: [] }), () => Response.json({ keys: [{ kid: "k1" }] })];
  t.mock.method(globalThis, "fetch", async () => await answers.shift()());
  for (let i = 0; i < 4; i += 1) await assert.rejects(githubKeys(), KeysUnread);
  assert.deepEqual(await githubKeys(), [{ kid: "k1" }]);
});

test("one bot told and the DevOps lead not: the job hears it isn't finished, and the next try tells only the lead", async () => {
  const w = await world();
  const lead = `notes/${w.idAt("organization/positions/devops/about.md")}.md`;
  await w.team.objects.put(lead, seat(6, "human", "unora"));
  const both = { ...RED, suspects: [A, B] };
  const half = await w.post(both, await w.token());
  assert.equal(half.status, 503);
  assert.match(half.error, /not everyone was told yet/);
  assert.equal(w.lines(TEX_BOX).length, 1);
  await w.team.objects.put(lead, seat(6, "bot", "basher"));
  assert.deepEqual(await w.post(both, await w.token()), { status: 200, sent: 1 });
  assert.equal(w.lines(TEX_BOX).length, 1, "the bot already told is not written to again");
  assert.equal(w.lines(LEAD_BOX).length, 1);
  assert.deepEqual(await w.post(both, await w.token()), { status: 200, sent: 0, already: true });
});

test("the mail went out and marking it sent failed: the next try sends nothing twice", async () => {
  const w = await world();
  let lost = 0;
  const env = failing(w.env, async (request) => {
    const done = JSON.stringify([...request.headers]).includes("redmain.done") || request.url.includes("redmain.done");
    if (done) lost += 1;
    return done;
  });
  assert.equal((await w.post(RED, await w.token(), { env })).status, 503);
  assert.equal(lost, 1, "the failure was the one meant");
  assert.equal(w.lines(TEX_BOX).length, 1);
  assert.deepEqual(await w.post(RED, await w.token()), { status: 200, sent: 0, already: true });
  assert.equal(w.all().length, 1);
  assert.equal(await w.index.claim({ run: RED.run, kind: "red", now: START + 86_400_000 }), "sent");
});

test("a claim nobody finished is given up after two minutes; one that was sent never is", async () => {
  const w = await world();
  assert.equal(await w.index.claim({ run: "9", kind: "red", now: START }), "yours");
  assert.equal(await w.index.claim({ run: "9", kind: "red", now: START + CLAIM_MS - 1 }), "held");
  assert.equal(await w.index.claim({ run: "9", kind: "red", now: START + CLAIM_MS }), "yours");
  await w.index.done({ run: "9", kind: "red" });
  await w.index.release({ run: "9", kind: "red" });
  assert.equal(await w.index.claim({ run: "9", kind: "red", now: START + 90 * 86_400_000 }), "sent");
});

test("before the first usage run, and where the deployment has no such mail, nothing is sent", async () => {
  const early = await world({ armed: false });
  assert.equal((await early.post(RED, await early.token())).status, 503);
  const off = await world({ settings: { CONTEXT_RED_MAIN_MAIL: undefined } });
  assert.equal((await off.post(RED, await off.token())).status, 404);
  const answer = await route(new Request(`https://gateway.test${RED_MAIN_PATH}`, { method: "POST" }), off.env, {});
  assert.equal(answer.status, 404);
  const on = await world();
  assert.equal((await route(new Request(`https://gateway.test${RED_MAIN_PATH}`, { method: "POST", body: "{}" }), on.env, {})).status, 401, "the gateway serves the door");
});

test("the hourly usage run says which workspace and owner the mail is for, only where the mail is on", async () => {
  const w = await usageWorld();
  await arm(w, w.alice, "data/usage/about.md");
  assert.equal(await redMainIndex(w.env).home(), null, "not on: nothing is kept");
  w.env.CONTEXT_RED_MAIN_MAIL = "on";
  w.clock.now += 3_600_000;
  await dataObject(w, w.alice.pwid).instance.alarm();
  assert.deepEqual(await redMainIndex(w.env).home(), { workspaceId: w.alice.pwid, userId: w.alice.user });
});

test("each bot's branches name its position; anyone else's name nobody", () => {
  assert.equal(positionOfBranch("tex-worker/x"), "pos-19");
  for (const branch of ["claude/x", "tex-worker", "constructor/x", "revert-main-aaaaaaaaaaaa", "", null]) assert.equal(positionOfBranch(branch), null, String(branch));
  for (const position of Object.values(BRANCH_POSITIONS)) assert.match(position, /^pos-[1-9]\d*$/);
  assert.match(noticeText({ kind: "red", run: "1", green: null, merges: [], position: "pos-6" }), /^\[topic: Main is red, run 1\] /);
});

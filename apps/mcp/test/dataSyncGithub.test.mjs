/**
 * GitHub, connected by an owner installing the deployment's read-only GitHub App (`src/data/connect/githubApp.js`,
 * `github.js`, the `github_start`, `github_finish` and `github_repos` ops of `POST /files/data-sync`), end to end
 * through the worker over real workspace objects in memory, with GitHub answered by host.
 *
 * The properties with teeth: an installation binds only when the state is the asking owner's own and GitHub lists
 * the installation among the ones that owner can reach; no token is kept, logged or answered (the owner's is
 * revoked, the installation's is minted each run, read-only); a run reads only the repositories picked.
 *
 * Sabotage record (temporary local edits, reverted; the named case failed each time):
 * 1. `finishGithub` skipping the state's person check: "a state that isn't this owner's own, or has expired, binds
 *    nothing" fails.
 * 2. `checkGithubInstall` skipping the installations list: "an installation the owner can't reach is refused, and
 *    nothing is kept" fails.
 * 3. `installationToken` asking without `READ_ONLY`: "an owner installs GitHub: ..." fails.
 * 4. `readGithub` ignoring the pick: "the owner picks repositories: ..." fails.
 * 5. `fillDeployed` taking a deployment that started before the merge: "a pull request's deployed is the first
 *    production deployment that ships its merge commit" fails.
 * 11. `fillDeployed` matching a release by when it started again (`release.started >= merged`): "a deploy that starts
 *    after a merge but ships an older commit does not make that merge live" fails.
 * 6. The deploy read sending `branch` too: "Deploy to Production runs are read on every branch: ..." fails.
 * 7. The deploy read's 404 no longer skipped: the same test fails, and "an owner installs GitHub: ..." fails too
 *    (repo supa/context answers 404 for its deploy workflow).
 * 8. `mergeSynced` (`sync/keep.js`) adding an incoming row whose key it already holds as a second row: the same test
 *    fails, and "an owner installs GitHub: ..." fails too.
 * 9. The deploy workflow read removed (`DEPLOY_WORKFLOWS` read as empty): "Deploy to Production runs are read on
 *    every branch: ..." and "a non-404 failure of the deploy read ..." fail, and "an owner installs GitHub: ..." fails.
 * 10. The deploy read taking its span from every kept run of the repository, as the default-branch read once did:
 *    "each workflow-runs read keeps its own window: ..." fails.
 * 13. `followUpOf` reading a label without the `follow-up:` prefix: "a pull request's follow_up is the kind from its
 *    follow-up: label ..." fails.
 * 14. `pullRequestRow` leaving `branch` out, or `PR_FIELDS` not asking for `headRefName`: "a pull request's branch is
 *    its head ref's name ..." and "an owner installs GitHub: ..." fail.
 * 15. `fillDeployed` counting every successful deployment again (no `run` check): "a replay run's production
 *    deployment on main does not make a pull request live ..." fails.
 * 16. `fillDeployed` counting every `deploy` "yes" run (or its deployment) as a release, not only Deploy to
 *    Production's, or no longer emptying a time no release accounts for: the same test fails.
 * 18. `isRelease` matching the release name exactly again: the same test fails (Tex's fast lane).
 * 19. `fillDeployed` shipping a tree release's prefix instead of its picks, still counting the head of a run that made
 *    a release deployment, or dropping an inactive release deployment: "a release deployment says what its run
 *    shipped ..." fails.
 * 17. `deployRow` reading the whole log link, not its run id: the same test fails.
 * 12. `withinReach` returning `repos` unfiltered: "a person who reaches one repository of an installation ..." fails,
 *    and "a binding kept before its reach was named ..." fails.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { SYNC_EVERY_MS } from "../src/data/sync/object.js";
import { READ_ONLY, installState, readInstallState } from "../src/data/connect/githubApp.js";
import { sealConnection } from "../src/data/connect/seal.js";
import { GITHUB_SETS, deployRow, fillDeployed, mergeShas, picksOf, pullRequestRow } from "../src/data/connect/github.js";
import { skip, NOW, SECRET, world, send, dataObject, roleOf } from "./dataSyncWorld.mjs";
import { CLIENT_ID, CLIENT_SECRET, CALLBACK, USER_TOKEN, INSTALL_TOKEN, INSTALLATION, CODE, ABOUT, CI_RUN, DEPLOY_RUN, withGithubApp, withSource, pr, github, start, finish, sheet, stateOf, logsOf, installed, firstRun } from "./dataSyncGithubWorld.mjs";

const sha = (n) => String(n).padStart(4, "0").repeat(10);
/** A merged pull request row whose squash merge made commit `sha(number)`. */
const merged = (number, opened, at) => ({ ...pullRequestRow("supa/app", pr(number, opened, at), sha(number)) });

test("a pull request's deployed is the first production deployment that ships its merge commit", () => {
  const pull = merged(3, "2026-11-20T09:00:00Z", "2026-11-24T10:00:00Z");
  assert.equal(pull.id, "supa/app#3");
  assert.equal(pull.merge_commit, sha(3));
  const before = merged(2, "2026-11-20T08:00:00Z", "2026-11-24T09:00:00Z");
  const deploys = [
    { repo: "supa/app", sha: sha(2), status: "success", started: "2026-11-24T09:30:00Z", finished: "2026-11-24T09:40:00Z", run: "none" },
    { repo: "supa/app", sha: sha(3), status: "failure", started: "2026-11-24T10:30:00Z", finished: "2026-11-24T10:35:00Z", run: "none" },
    { repo: "supa/app", sha: sha(3), status: "success", started: "2026-11-24T11:00:00Z", finished: "2026-11-24T11:20:00Z", run: "none" },
    { repo: "supa/site", sha: sha(3), status: "success", started: "2026-11-24T10:10:00Z", finished: "2026-11-24T10:12:00Z", run: "none" },
  ];
  assert.deepEqual(fillDeployed([pull], deploys, [], [pull, before]).map((row) => row.deployed), ["2026-11-24T11:20:00Z"]);
  assert.deepEqual(fillDeployed([{ ...pull, merged: "" }], deploys, [], [pull, before]), []);
  assert.equal(pullRequestRow("supa/app", pr(4, "2026-11-20T09:00:00Z", null), sha(4)).merge_commit, "", "an open pull request names no merge commit");
  assert.equal(pullRequestRow("supa/app", pr(5, "2026-11-20T09:00:00Z", "2026-11-24T10:00:00Z"), null).merge_commit, "none", "a merge GitHub names no commit for is not read again");
  assert.equal(pullRequestRow("supa/app", pr(5, "2026-11-20T09:00:00Z", "2026-11-24T10:00:00Z")).merge_commit, "", "a merge not reached this run is read again");
  assert.notEqual(merged(6, "2026-11-20T09:00:00Z", "2026-11-24T10:00:00Z").merge_commit, "f".repeat(40), "the branch head is never the merge commit");
});

test("a pull request's follow_up is the kind from its follow-up: label, and nothing else is read", () => {
  const at = (labels) => pullRequestRow("supa/app", { ...pr(6, "2026-11-20T09:00:00Z", "2026-11-24T10:00:00Z"), labels: { nodes: labels.map((name) => ({ name })) } });
  assert.equal(at(["bug", "follow-up:service-contract"]).follow_up, "service-contract");
  assert.equal(at(["Follow-up:None"]).follow_up, "none", "a label's case does not matter");
  assert.equal(at(["follow-up:none", "follow-up:other"]).follow_up, "none", "the first follow-up label wins");
  assert.equal(at(["bug"]).follow_up, "", "a pull request with no follow-up label has none");
  assert.equal(pullRequestRow("supa/app", { ...pr(7, "2026-11-20T09:00:00Z", null), body: "Follows: #1 (other)" }).follow_up, "", "a body is never read");
});

test("a pull request's project is the ids from its project: labels, and nothing else is read", () => {
  const at = (labels) => pullRequestRow("supa/app", { ...pr(6, "2026-11-20T09:00:00Z", "2026-11-24T10:00:00Z"), labels: { nodes: labels.map((name) => ({ name })) } });
  assert.equal(at(["bug", "project:SUPA-12"]).project, "SUPA-12");
  assert.equal(at(["project:SUPA-12", "project:SUPA-40", "project:SUPA-12"]).project, "SUPA-12, SUPA-40", "several, once each");
  assert.equal(at(["project:none"]).project, "none");
  assert.equal(at(["bug"]).project, "", "a pull request with no project label has none");
  assert.equal(pullRequestRow("supa/app", { ...pr(7, "2026-11-20T09:00:00Z", null), body: "Project: SUPA-1" }).project, "", "a body is never read");
});

test("a pull request's branch is its head ref's name, on one line and clipped to 120 characters", () => {
  const at = (headRefName) => pullRequestRow("supa/app", { ...pr(8, "2026-11-20T09:00:00Z", null), headRefName });
  assert.equal(at("claude/fix-the-thing").branch, "claude/fix-the-thing");
  assert.equal(at("x".repeat(200)).branch, "x".repeat(120), "a long branch name is clipped");
  assert.equal(at("one\ntwo").branch, "one two", "a branch name stays on one line");
  assert.equal(at(undefined).branch, "", "a pull request GitHub names no branch for has none");
  assert.equal(at("claude/fix").merge_commit, "", "the branch is never taken for the merge commit");
});

test("a deploy that starts after a merge but ships an older commit does not make that merge live", () => {
  // 2026-11-26: one change merged at 21:50, a second at 21:53, and the deploy of the first started at 21:54. Matching by
  // start time made the second live with it; 104 of 573 pull requests that week read about 5 minutes early.
  const first = merged(4375, "2026-11-26T21:46:52Z", "2026-11-26T21:50:24Z");
  const second = merged(4373, "2026-11-26T21:42:02Z", "2026-11-26T21:53:27Z");
  const runs = [
    { repo: "supa/app", workflow: "Deploy to Production", deploy: "yes", conclusion: "success", branch: `prod-deploy/${sha(4375).slice(0, 12)}`, sha: sha(4375), started: "2026-11-26T21:54:33Z", finished: "2026-11-26T21:59:44Z" },
    // A run kept before `sha` was read: its branch names the commit.
    { repo: "supa/app", workflow: "Deploy to Production", deploy: "yes", conclusion: "success", branch: `prod-deploy/${sha(4373).slice(0, 12)}`, started: "2026-11-26T21:57:37Z", finished: "2026-11-26T22:03:00Z" },
  ];
  const known = [first, second];
  assert.deepEqual(fillDeployed(known, [], runs, known).map((row) => [row.number, row.deployed]), [["4375", "2026-11-26T21:59:44Z"], ["4373", "2026-11-26T22:03:00Z"]]);
  // A later commit's release ships every earlier merge too, and a release whose commit is no known merge ships none.
  const later = merged(4376, "2026-11-26T21:55:00Z", "2026-11-26T21:56:00Z");
  const both = [{ repo: "supa/app", workflow: "Deploy to Production", deploy: "yes", conclusion: "success", sha: sha(4376), started: "2026-11-26T21:57:00Z", finished: "2026-11-26T22:01:00Z" }, { repo: "supa/app", workflow: "Deploy to Production", deploy: "yes", conclusion: "success", sha: "f".repeat(40), started: "2026-11-26T21:55:00Z", finished: "2026-11-26T21:58:00Z" }];
  assert.deepEqual(fillDeployed([second], [], both, [first, second, later]).map((row) => row.deployed), ["2026-11-26T22:01:00Z"]);
});

test("a superseded deploy still ships: deployed comes from the first successful Deploy to Production run of its commit", () => {
  // GitHub marks every older production deployment "inactive" once a newer one goes out, and that status's time is
  // when it was superseded. Matching only "success" deployments left every merged pull request waiting for the one
  // live deployment, so open to live read days (2026-11-25).
  const pull = merged(3, "2026-11-24T09:58:00Z", "2026-11-24T10:00:00Z");
  const deploys = [
    { repo: "supa/app", sha: sha(3), status: "inactive", started: "2026-11-24T10:05:00Z", finished: "2026-11-25T06:00:00Z", run: "none" },
    { repo: "supa/app", sha: sha(3), status: "success", started: "2026-11-25T05:50:00Z", finished: "2026-11-25T06:00:00Z", run: "none" },
  ];
  const runs = [
    { repo: "supa/app", workflow: "Deploy to Production", deploy: "yes", conclusion: "failure", sha: sha(3), started: "2026-11-24T10:02:00Z", finished: "2026-11-24T10:06:00Z" },
    { repo: "supa/app", workflow: "CI", conclusion: "success", sha: sha(3), started: "2026-11-24T10:01:00Z", finished: "2026-11-24T10:04:00Z" },
    { repo: "supa/app", workflow: "Deploy to Production", deploy: "yes", conclusion: "success", sha: sha(3), started: "2026-11-24T10:08:00Z", finished: "2026-11-24T10:12:00Z" },
    { repo: "supa/site", workflow: "Deploy to Production", deploy: "yes", conclusion: "success", sha: sha(3), started: "2026-11-24T10:03:00Z", finished: "2026-11-24T10:04:00Z" },
  ];
  assert.deepEqual(fillDeployed([pull], deploys, runs).map((row) => row.deployed), ["2026-11-24T10:12:00Z"]);
});

test("a deployed time filled wrong is corrected once the runs cover its merge, and kept when they don't", () => {
  const runs = [
    { repo: "supa/app", workflow: "Deploy to Production", deploy: "yes", conclusion: "success", sha: sha(1), started: "2026-11-20T09:00:00Z", finished: "2026-11-20T09:04:00Z" },
    { repo: "supa/app", workflow: "Deploy to Production", deploy: "yes", conclusion: "success", sha: sha(3), started: "2026-11-20T10:08:00Z", finished: "2026-11-20T10:12:00Z" },
  ];
  const wrong = { ...merged(3, "2026-11-20T09:58:00Z", "2026-11-20T10:00:00Z"), deployed: "2026-11-25T06:00:00Z" };
  assert.deepEqual(fillDeployed([wrong], [], runs).map((row) => row.deployed), ["2026-11-20T10:12:00Z"]);
  const right = { ...wrong, deployed: "2026-11-20T10:12:00Z" };
  assert.deepEqual(fillDeployed([right], [], runs), [], "a row already right is not rewritten");
  const older = { ...merged(2, "2026-11-01T09:00:00Z", "2026-11-01T10:00:00Z"), deployed: "2026-11-01T10:20:00Z" };
  assert.deepEqual(fillDeployed([older], [], runs, [older, wrong]), [], "a merge before the kept runs keeps the time it had");
});

test("a replay run's production deployment on main does not make a pull request live; Deploy to Production's does", () => {
  // 2026-12-08 (Tex Worker): about 29 Tex workflows (replay, nightly, AI gates, benchmarks, Lab) run in the production
  // environment for its secrets, and every job that names an environment makes a deployment there, so Tex pull
  // requests read live about 10 minutes after merge.
  const pull = merged(7, "2026-12-07T09:00:00Z", "2026-12-07T10:00:00Z");
  const replayRun = { id: "8001", repo: "supa/app", workflow: "Tex replay", deploy: "", branch: "main", conclusion: "success", sha: sha(7), started: "2026-12-07T10:01:00Z", finished: "2026-12-07T10:11:00Z" };
  const deployRun = { id: "8002", repo: "supa/app", workflow: "Deploy to Production", deploy: "yes", branch: "main", conclusion: "success", sha: sha(7), started: "2026-12-07T13:00:00Z", finished: "2026-12-07T13:20:00Z" };
  const deployment = (id, run, finished) => ({ id, repo: "supa/app", sha: sha(7), environment: "production", status: "success", started: "2026-12-07T10:01:00Z", finished, run });
  const replay = deployment("9001", "8001", "2026-12-07T10:10:00Z");
  assert.deepEqual(fillDeployed([pull], [replay], [replayRun]), [], "the replay's deployment is no release");
  assert.deepEqual(fillDeployed([pull], [{ ...replay, run: "" }], [replayRun]), [], "a deployment kept before run was read is none");
  const release = { ...deployment("9002", "8002", "2026-12-07T13:15:00Z"), started: "2026-12-07T13:01:00Z" };
  assert.deepEqual(fillDeployed([pull], [replay, release], [replayRun, deployRun]).map((row) => row.deployed), ["2026-12-07T13:15:00Z"], "Deploy to Production's own deployment is the release");
  assert.deepEqual(fillDeployed([pull], [replay], [replayRun, deployRun]).map((row) => row.deployed), ["2026-12-07T13:20:00Z"], "its run alone is too");
  assert.deepEqual(fillDeployed([pull], [{ ...replay, run: "none" }], []).map((row) => row.deployed), ["2026-12-07T10:10:00Z"], "a deployment no Actions run made is still a release");
  // A runner-only dispatch of another production deploy workflow ships no Worker: neither its run nor its deployment
  // is a release, though the run still counts as a deploy (`deploy` "yes").
  const runner = { ...deployRun, id: "8003", workflow: "Deploy Tex Lab Runner (production)", finished: "2026-12-07T13:05:00Z" };
  assert.deepEqual(fillDeployed([pull], [deployment("9003", "8003", "2026-12-07T13:04:00Z")], [runner]), [], "a runner-only dispatch stamps nothing");
  // A run-name may extend the release workflow's name: Tex's fast lane is still a release.
  const fastLane = { ...deployRun, id: "8004", workflow: "Deploy to Production (fast lane)", finished: "2026-12-07T13:10:00Z" };
  assert.deepEqual(fillDeployed([pull], [deployment("9004", "8004", "2026-12-07T13:08:00Z")], [fastLane]).map((row) => row.deployed), ["2026-12-07T13:08:00Z"], "a fast-lane release's deployment counts");
  assert.deepEqual(fillDeployed([pull], [], [fastLane]).map((row) => row.deployed), ["2026-12-07T13:10:00Z"], "a fast-lane release's run counts");
  assert.deepEqual(fillDeployed([pull], [], [{ ...fastLane, workflow: "Deploy to Productions" }]), [], "only the name itself or the name and a space");
  // A component deploy Deploy to Production calls runs inside the caller's run, so its deployment names the caller.
  assert.deepEqual(fillDeployed([pull], [{ ...release, environment: "production-router" }], [{ ...deployRun, conclusion: "in_progress" }]).map((row) => row.deployed), ["2026-12-07T13:15:00Z"], "a called component's deployment counts under its caller's run");
  // A pull request the replay already stamped is emptied until the real release ships it.
  const stamped = { ...pull, deployed: "2026-12-07T10:10:00Z" };
  const earlier = { ...deployRun, id: "8000", sha: sha(6), started: "2026-12-07T09:30:00Z", finished: "2026-12-07T09:40:00Z" };
  const known = [stamped, merged(6, "2026-12-07T08:00:00Z", "2026-12-07T09:20:00Z")];
  assert.deepEqual(fillDeployed([stamped], [replay], [earlier, replayRun], known).map((row) => row.deployed), [""]);
  assert.deepEqual(fillDeployed([stamped], [replay, release], [earlier, replayRun, deployRun], known).map((row) => row.deployed), ["2026-12-07T13:15:00Z"]);
  // The run that made a deployment is read from its latest status's log link.
  const node = (logUrl) => ({ databaseId: 9003, commitOid: sha(7), environment: "production", createdAt: "2026-12-07T10:01:00Z", latestStatus: { state: "SUCCESS", createdAt: "2026-12-07T10:10:00Z", logUrl } });
  assert.equal(deployRow("supa/app", node("https://github.com/supa/app/actions/runs/8001/job/123")).run, "8001");
  assert.equal(deployRow("supa/app", node("https://vercel.com/supa/app/abc")).run, "none");
  assert.equal(deployRow("supa/app", node(null)).run, "none");
});

test("a release deployment says what its run shipped: its target in order, or a tree's picks and nothing else", () => {
  // 2026-12-08 (Tex Worker, t_kinm): a Tex release run and its job deployments carry main's head when it was
  // dispatched, not what it shipped, and a fast-lane tree (tex#678) is cherry-picked onto production, so its commit is
  // no pull request's merge. The release run makes a deployment of its own (task "release", ref = target, payload picks).
  const [a, b, c, d] = [11, 12, 13, 14].map((n, i) => merged(n, "2026-12-07T08:00:00Z", `2026-12-07T1${i}:00:00Z`));
  const known = [a, b, c, d];
  const run = { id: "8100", repo: "supa/app", workflow: "Deploy to Production (fast lane)", deploy: "yes", branch: "main", conclusion: "success", sha: sha(14), started: "2026-12-07T15:00:00Z", finished: "2026-12-07T15:30:00Z" };
  const jobDeploy = { id: "9100", repo: "supa/app", sha: sha(14), environment: "production", status: "success", started: "2026-12-07T15:05:00Z", finished: "2026-12-07T15:20:00Z", run: "8100", task: "deploy", picks: "" };
  const tree = { ...jobDeploy, id: "9101", sha: "e".repeat(40), started: "2026-12-07T15:25:00Z", finished: "2026-12-07T15:25:01Z", task: "release", picks: `${sha(12)} ${sha(14)}` };
  const live = (deploys, runs = [run]) => Object.fromEntries(fillDeployed(known, deploys, runs, known).map((row) => [row.number, row.deployed]));
  assert.deepEqual(live([jobDeploy, tree]), { 12: "2026-12-07T15:25:00Z", 14: "2026-12-07T15:25:00Z" }, "a tree release stamps exactly its picks, not #11 or #13 merged before them");
  assert.deepEqual(live([jobDeploy]), { 11: "2026-12-07T15:20:00Z", 12: "2026-12-07T15:20:00Z", 13: "2026-12-07T15:20:00Z", 14: "2026-12-07T15:20:00Z" }, "without one, today's rule: the run's head");
  assert.deepEqual(live([jobDeploy, { ...tree, status: "inactive", finished: "2026-12-08T01:00:00Z" }]), { 12: "2026-12-07T15:25:00Z", 14: "2026-12-07T15:25:00Z" }, "superseded later, it still shipped then");
  // An in-order release that shipped an older target than its head (#13 shipped, #14 still on staging).
  const inOrder = { ...tree, id: "9102", sha: sha(13), picks: "" };
  assert.deepEqual(live([jobDeploy, inOrder]), { 11: "2026-12-07T15:25:00Z", 12: "2026-12-07T15:25:00Z", 13: "2026-12-07T15:25:00Z" }, "an in-order release ships its target and what came before, never its head");
  // A release deployment counts only from a release run: a replay can't say it shipped anything.
  assert.deepEqual(live([{ ...tree, run: "8101" }], [run, { ...run, id: "8101", workflow: "Tex replay", deploy: "" }]), { 11: "2026-12-07T15:30:00Z", 12: "2026-12-07T15:30:00Z", 13: "2026-12-07T15:30:00Z", 14: "2026-12-07T15:30:00Z" });
  // The payload is read for full shas only.
  assert.equal(picksOf(JSON.stringify({ picks: [sha(12), "nope", sha(12).toUpperCase(), sha(14)] })), `${sha(12)} ${sha(14)}`);
  // Tex's first tree release (Dec 9, 4:17 AM ET) read back with no picks: its payload came back encoded twice.
  assert.equal(picksOf(JSON.stringify(JSON.stringify({ picks: [sha(12), sha(14)] }))), `${sha(12)} ${sha(14)}`, "a payload encoded twice is still read");
  assert.equal(picksOf({ picks: [sha(12)] }), sha(12), "an object payload is read as it is");
  assert.equal(picksOf(JSON.stringify(JSON.stringify(JSON.stringify({ picks: [sha(12)] })))), "", "three encodings deep is not a payload");
  assert.equal(picksOf("{not json"), "");
  assert.equal(picksOf(""), "");
  const node = (task, payload) => ({ databaseId: 9200, commitOid: "e".repeat(40), environment: "production", createdAt: "2026-12-07T15:25:00Z", task, payload, latestStatus: { state: "SUCCESS", createdAt: "2026-12-07T15:25:01Z", logUrl: "https://github.com/supa/app/actions/runs/8100" } });
  assert.deepEqual([deployRow("supa/app", node("release", JSON.stringify({ picks: [sha(12)] }))).picks, deployRow("supa/app", node("release", JSON.stringify({ picks: [sha(12)] }))).task], [sha(12), "release"]);
  assert.equal(deployRow("supa/app", node("deploy", JSON.stringify({ picks: [sha(12)] }))).picks, "", "only a release deployment's picks are read");
});

/** GitHub's closed pull request list for `count` pull requests (#count down to #1), and every page it was asked for. */
function closedList(count, shaOf = sha) {
  const pages = [];
  const fetcher = async (url) => {
    const query = new URL(url).searchParams;
    const size = Number(query.get("per_page"));
    const page = Number(query.get("page"));
    pages.push(page);
    const numbers = Array.from({ length: Math.max(0, Math.min(size, count - (page - 1) * size)) }, (_, i) => count - (page - 1) * size - i);
    return Response.json(numbers.map((number) => ({ number, merge_commit_sha: shaOf(number), head: { sha: "f".repeat(40) } })));
  };
  return { fetcher, pages };
}

test("merge commits are found page by page in GitHub's closed list, deep history included, without one call per pull request", async () => {
  const { fetcher, pages } = closedList(9000);
  const recent = [8999, 8990, 8950];
  const slice = Array.from({ length: 500 }, (_, i) => 2400 - i);
  const got = await mergeShas({ fetcher, token: "t", repo: "supa/app", numbers: [...recent, ...slice, 3] });
  assert.equal(got.ok, true);
  for (const number of [...recent, ...slice, 3]) assert.equal(got.shas.get(number), sha(number), `#${number}`);
  // 503 pull requests over 180 pages: the ten pages the slice spans, and a few to find each run of numbers.
  assert.ok(pages.length <= 40, `${pages.length} pages read`);
  assert.equal(new Set(pages).size, pages.length, "a page was read twice");
  // GitHub naming no commit is null (the row says "none"); a number past the end is not reached.
  const none = await mergeShas({ ...closedList(120, (number) => (number === 7 ? null : sha(number))), token: "t", repo: "supa/app", numbers: [7, 500] });
  assert.deepEqual([...none.shas], [[7, null]]);
});

test("merge commit reads stop at their page budget, and a refused page fails the read", async () => {
  const { fetcher, pages } = closedList(100_000);
  const numbers = Array.from({ length: 60 }, (_, i) => 99_000 - i * 1500);
  const got = await mergeShas({ fetcher, token: "t", repo: "supa/app", numbers });
  assert.equal(got.ok, true);
  assert.ok(pages.length <= 40, `${pages.length} pages read`);
  assert.ok(got.shas.size > 0 && got.shas.size < numbers.length, `${got.shas.size} reached`);
  for (const [number, value] of got.shas) assert.equal(value, sha(number));
  const refused = await mergeShas({ fetcher: async () => new Response("{}", { status: 403 }), token: "t", repo: "supa/app", numbers: [5] });
  assert.equal(refused.ok, false);
});

test("an install state holds only its own signature, for 30 minutes", async () => {
  const state = await installState({ secret: SECRET, workspaceId: "pAlice", userId: "uAlice", noteId: "n1", nowMs: NOW });
  assert.deepEqual(await readInstallState({ secret: SECRET, state, nowMs: NOW + 60_000 }), { workspaceId: "pAlice", userId: "uAlice", noteId: "n1" });
  assert.equal(await readInstallState({ secret: SECRET, state, nowMs: NOW + 31 * 60_000 }), null);
  assert.equal(await readInstallState({ secret: `${SECRET}-other`, state, nowMs: NOW }), null);
  const [body, mac] = state.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), w: "pBob" })).toString("base64url");
  assert.equal(await readInstallState({ secret: SECRET, state: `${forged}.${mac}`, nowMs: NOW }), null);
});

test("an owner installs GitHub: the owner's token is revoked, nothing is kept but the installation, and three sheets fill", { skip }, async () => {
  const w = await world();
  const { ids, seen, state } = await installed(w);
  const { result: done, lines: finishLines } = await logsOf(() => finish(w, w.alice, state));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.armed, true);
  // The answer does not wait for the first run: nothing read GitHub's data, and the run is queued for the alarm.
  assert.equal(done.body.last, null, JSON.stringify(done.body));
  assert.equal(seen.some((call) => call.path === "/graphql" || call.path.endsWith("/actions/runs")), false, "a run happened inside the answer");
  const object = dataObject(w, "pAlice");
  assert.equal(object.storage.alarm, NOW);
  assert.ok(object.storage.map.get("soon").includes(ids.about));
  // The owner's own token asked who could reach the installation, then was revoked.
  assert.ok(seen.some((call) => call.path === "/user/installations" && call.auth === `Bearer ${USER_TOKEN}`));
  assert.ok(seen.some((call) => call.path === `/applications/${CLIENT_ID}/token` && call.method === "DELETE"));
  // The alarm runs the queued source: its sheets fill, and the alarm goes back to the hourly time.
  const { lines: runLines } = await logsOf(() => object.instance.alarm());
  const lines = [...finishLines, ...runLines];
  assert.equal(object.storage.map.get("sources")[ids.about].last.outcome, "ok", JSON.stringify(object.storage.map.get("sources")[ids.about].last));
  assert.equal(object.storage.alarm, NOW + SYNC_EVERY_MS);
  // Every installation token asked for exactly read-only access.
  const mints = seen.filter((call) => call.path.endsWith("/access_tokens"));
  assert.ok(mints.length >= 1);
  for (const mint of mints) assert.deepEqual(mint.body, { permissions: { ...READ_ONLY } });
  // No token in an answer, a log, the object's storage or the bucket.
  for (const secret of [USER_TOKEN, INSTALL_TOKEN, CODE]) {
    assert.equal(JSON.stringify(done.body).includes(secret), false);
    assert.equal(lines.some((line) => line.includes(secret)), false, `${secret} reached a log`);
    assert.equal(JSON.stringify([...object.storage.map.values()]).includes(secret), false);
    for (const [key, value] of w.alice.bucket.objects) assert.equal(String(value.body ?? "").includes(secret), false, key);
  }
  assert.equal(typeof object.storage.map.get("connections").github.sealed, "string");
  assert.equal(object.storage.alarm, NOW + SYNC_EVERY_MS);
  const pulls = (await sheet(w.alice, ids.pulls)).rows;
  assert.deepEqual(
    pulls.map((row) => [row.id, row.merged, row.deployed, row.lines_added, row.merge_commit]).sort(),
    [
      ["supa/app#1", "", "", "10", ""],
      ["supa/app#2", "2026-11-24T10:00:00Z", "2026-11-24T11:20:00Z", "20", "b".repeat(40)],
    ],
  );
  assert.deepEqual(pulls.map((row) => [row.id, row.branch]).sort(), [["supa/app#1", "change-1"], ["supa/app#2", "change-2"]]);
  assert.ok(seen.some((call) => call.path === "/graphql" && call.body.query.includes("headRefName")), "GraphQL was not asked for the branch");
  // The merge commit is the REST pull request field, read with the installation token; GraphQL is never asked for
  // mergeCommit, which needs Contents (an earlier change asked, and every run failed).
  assert.equal(seen.some((call) => call.path === "/graphql" && call.body.query.includes("mergeCommit")), false, "GraphQL was asked for mergeCommit");
  assert.ok(seen.some((call) => call.path === "/repos/supa/app/pulls" && call.auth === `Bearer ${INSTALL_TOKEN}`));
  assert.equal(seen.some((call) => call.path === "/repos/supa/context/pulls"), false, "a repository with no merged pull request read was listed");
  assert.deepEqual((await sheet(w.alice, ids.deploys)).rows.map((row) => [row.id, row.status]).sort(), [["901", "success"], ["902", "success"]]);
  assert.deepEqual(
    (await sheet(w.alice, ids.runs)).rows.map((row) => [row.id, row.workflow, row.branch, row.conclusion]).sort(),
    [
      ["5001", "CI", "main", "success"],
      ["7001", "Deploy to Production", `prod-deploy/${"c".repeat(40)}`, "failure"],
    ],
  );
  assert.ok(w.net.calls.every((url) => ["api.github.com", "github.com"].includes(new URL(url).hostname)));
});

test("Deploy to Production runs are read on every branch: no branch param, the workflow's own URL, a repo without it skipped, a run both reads find stored once", { skip }, async () => {
  const w = await world();
  const deployOnMain = { id: 7002, name: "Deploy to Production", head_branch: "main", run_started_at: "2026-11-25T09:00:00Z", updated_at: "2026-11-25T09:10:00Z", conclusion: "success" };
  const { ids, seen, state } = await installed(w, {
    mainRuns: (repo) => (repo === "supa/app" ? [CI_RUN, deployOnMain] : []),
    deployRuns: (repo) => (repo === "supa/app" ? [DEPLOY_RUN, deployOnMain] : new Response("{}", { status: 404 })),
  });
  const last = await firstRun(w, state);
  assert.equal(last.outcome, "ok", JSON.stringify(last));
  const deployCalls = seen.filter((call) => /\/actions\/workflows\/\d+\/runs$/.test(call.path));
  assert.ok(deployCalls.some((call) => call.query.has("created")), "the deploy read ran");
  for (const call of deployCalls) {
    assert.equal(call.query.has("branch"), false, "the deploy read takes no branch");
    assert.equal(call.query.get("status"), "completed");
    assert.equal(call.query.get("per_page"), "100");
    assert.ok(call.query.has("created"));
  }
  assert.ok(deployCalls.some((call) => call.path === "/repos/supa/app/actions/workflows/11/runs"), "supa/app's deploy read was made by the workflow's id");
  assert.ok(deployCalls.some((call) => call.path === "/repos/supa/context/actions/workflows/21/runs"), "supa/context's deploy read was made");
  assert.equal(deployCalls.some((call) => call.path.endsWith("/workflows/12/runs")), false, "CI is not read as a deploy");
  const mainCalls = seen.filter((call) => call.path === "/repos/supa/app/actions/runs");
  assert.ok(mainCalls.length > 0);
  for (const call of mainCalls) assert.equal(call.query.get("branch"), "main");
  const rows = (await sheet(w.alice, ids.runs)).rows;
  assert.deepEqual(rows.map((row) => row.id).sort(), ["5001", "7001", "7002"]);
  const text = await (await w.alice.bucket.get(`files/${ids.runs}.csv`)).text();
  assert.equal(text.split("\n").filter((line) => line.startsWith("7002,")).length, 1, "run 7002 is stored once");
});

test("each workflow-runs read keeps its own window: kept default-branch runs don't cut the deploy read to a day", { skip }, async () => {
  const w = await world();
  const { ids, seen, state } = await installed(w);
  const runFloor = NOW - GITHUB_SETS[2].keepDays * 86_400_000;
  const kept = [
    "id,repo,workflow,branch,started,finished,conclusion",
    "4001,supa/app,CI,main,2026-11-24T12:00:00Z,2026-11-24T12:05:00Z,success",
    "4002,supa/app,CI,main,2026-11-14T00:00:00Z,2026-11-14T00:05:00Z,success",
  ].join("\n");
  await w.alice.bucket.put(`files/${ids.runs}.csv`, `${kept}\n`);
  const last = await firstRun(w, state);
  assert.equal(last.outcome, "ok", JSON.stringify(last));
  const created = (path) => seen.filter((call) => call.path === path).map((call) => call.query.get("created"));
  // The default-branch read: a day before its newest kept run, then the history back to the floor.
  assert.deepEqual(created("/repos/supa/app/actions/runs"), [">=2026-11-23T12:00:00.000Z", `${new Date(runFloor).toISOString()}..2026-11-14T00:00:00.000Z`]);
  // The deploy read has no kept rows of its own yet, so it reads the whole kept window.
  assert.deepEqual(created("/repos/supa/app/actions/workflows/11/runs"), [`>=${new Date(runFloor).toISOString()}`]);
});

test("sheets kept before commits were read gain merge_commit and sha, kept pull requests are read again, and deployed is matched by commit", { skip }, async () => {
  const w = await world();
  const queries = [];
  const search = (q) => (queries.push(q), q.startsWith("repo:supa/app ") ? [pr(3, "2026-11-22T09:00:00Z", "2026-11-22T10:00:00Z")] : []);
  const { ids, state } = await installed(w, { search });
  await w.alice.bucket.put(`files/${ids.pulls}.csv`, ["id,repo,number,title,author,opened:date,merged:date,deployed:date,lines_added:number,lines_removed:number", "supa/app#3,supa/app,3,Change 3,dev,2026-11-22T09:00:00Z,2026-11-22T10:00:00Z,2026-11-22T10:03:00Z,30,3", ""].join("\n"));
  await w.alice.bucket.put(`files/${ids.runs}.csv`, [
    "id,repo,workflow,branch,started:date,finished:date,conclusion",
    `6000,supa/app,Deploy to Production,prod-deploy/${"y".repeat(12)},2026-11-22T09:50:00Z,2026-11-22T09:58:00Z,success`,
    // Started after #3 merged, but shipped an older commit: the old rule took it.
    `6001,supa/app,Deploy to Production,prod-deploy/${"z".repeat(12)},2026-11-22T10:01:00Z,2026-11-22T10:03:00Z,success`,
    `6002,supa/app,Deploy to Production,prod-deploy/${"c".repeat(12)},2026-11-22T10:05:00Z,2026-11-22T10:15:00Z,success`,
    "",
  ].join("\n"));
  const last = await firstRun(w, state);
  assert.equal(last.outcome, "ok", JSON.stringify(last));
  assert.ok(queries.some((q) => q.startsWith("repo:supa/app ") && q.includes("created:") && q.includes("..2026-11-23")), queries.join(" | "));
  const pulls = await sheet(w.alice, ids.pulls);
  assert.ok(pulls.columns.some((c) => c.name === "merge_commit"));
  assert.deepEqual(pulls.rows.filter((row) => row.id === "supa/app#3").map((row) => [row.merge_commit, row.deployed]), [["c".repeat(40), "2026-11-22T10:15:00Z"]]);
  assert.ok(pulls.columns.some((c) => c.name === "branch"), "a sheet kept before branch was read gains the column");
  assert.deepEqual(pulls.rows.filter((row) => row.id === "supa/app#3").map((row) => row.branch), ["change-3"], "a kept pull request read again gains its branch");
  const runs = await sheet(w.alice, ids.runs);
  assert.ok(runs.columns.some((c) => c.name === "sha"));
  assert.deepEqual(runs.rows.filter((row) => row.id === "6001").map((row) => row.sha), [""], "a kept run keeps an empty sha; its branch names the commit");
});

test("a merge commit already kept stays when a run's list does not reach it", { skip }, async () => {
  const w = await world();
  const { ids, state } = await installed(w, { closed: () => [] });
  await w.alice.bucket.put(`files/${ids.pulls}.csv`, [
    "id,repo,number,title,author,opened:date,merged:date,deployed:date,lines_added:number,lines_removed:number,merge_commit,follow_up",
    `supa/app#2,supa/app,2,Change 2,dev,2026-11-24T09:00:00Z,2026-11-24T10:00:00Z,,20,2,${"b".repeat(40)},`,
    "",
  ].join("\n"));
  const last = await firstRun(w, state);
  assert.equal(last.outcome, "ok", JSON.stringify(last));
  const pulls = (await sheet(w.alice, ids.pulls)).rows;
  assert.deepEqual(pulls.filter((row) => row.id === "supa/app#2").map((row) => [row.merge_commit, row.deployed]), [["b".repeat(40), "2026-11-24T11:20:00Z"]]);
});

test("a refused merge commit list fails the run and writes nothing", { skip }, async () => {
  const w = await world();
  const { ids, state } = await installed(w, { closed: () => { throw new Error("unreachable"); } });
  w.net.answers.set("api.github.com", ((answer) => (url, init) => (new URL(url).pathname.endsWith("/pulls") ? new Response("{}", { status: 403 }) : answer(url, init)))(w.net.answers.get("api.github.com")));
  const last = await firstRun(w, state);
  assert.notEqual(last.outcome, "ok", JSON.stringify(last));
  assert.deepEqual((await sheet(w.alice, ids.pulls)).rows, []);
});

test("a non-404 failure of the deploy read fails the run and keeps no workflow runs", { skip }, async () => {
  const w = await world();
  const { ids, state } = await installed(w, { deployRuns: (repo) => (repo === "supa/app" ? new Response("{}", { status: 500 }) : []) });
  const last = await firstRun(w, state);
  assert.notEqual(last.outcome, "ok", JSON.stringify(last));
  assert.equal((await sheet(w.alice, ids.runs)).rows.length, 0);
});

test("a state that isn't this owner's own, or has expired, binds nothing", { skip }, async () => {
  const w = await world();
  const { ids, seen } = await installed(w);
  const others = await installState({ secret: SECRET, workspaceId: "pAlice", userId: "uMallory", noteId: ids.about, nowMs: Date.now() });
  const elsewhere = await installState({ secret: SECRET, workspaceId: "pBob", userId: "uAlice", noteId: ids.about, nowMs: Date.now() });
  const stale = await installState({ secret: SECRET, workspaceId: "pAlice", userId: "uAlice", noteId: ids.about, nowMs: Date.now() - 31 * 60_000 });
  assert.equal((await finish(w, w.alice, others)).status, 403);
  assert.equal((await finish(w, w.alice, elsewhere)).status, 403);
  assert.equal((await finish(w, w.alice, stale)).status, 400);
  assert.equal(seen.filter((call) => call.host === "github.com").length, 0, "no code was traded");
  assert.equal(dataObject(w, "pAlice")?.storage.map.get("connections"), undefined);
});

test("an installation the owner can't reach is refused, and nothing is kept", { skip }, async () => {
  const w = await world();
  withGithubApp(w);
  await withSource(w, w.alice);
  const seen = github(w, { installations: [12] });
  const done = await finish(w, w.alice, stateOf(await start(w, w.alice)));
  assert.equal(done.status, 400);
  assert.match(done.body.message, /isn't one you can reach/);
  assert.ok(seen.some((call) => call.method === "DELETE"), "the owner's token was revoked anyway");
  assert.equal(seen.some((call) => call.path.endsWith("/access_tokens")), false);
  assert.equal(dataObject(w, "pAlice").storage.map.get("connections"), undefined);
});

// Sabotage: drop `redirect_uri` from the exchange and the first assertion fails; drop `tradeRefusal`'s reason and the
// message assertions fail.
test("a refused code exchange binds nothing and says GitHub's reason, never a secret", { skip }, async () => {
  const w = await world();
  const { seen, state } = await installed(w);
  const { result: done, lines } = await logsOf(() => finish(w, w.alice, state, { code: "staleCode999" }));
  const traded = seen.find((call) => call.host === "github.com");
  assert.equal(traded.body.redirect_uri, CALLBACK);
  assert.equal(done.status, 400);
  assert.match(done.body.message, /didn't confirm who approved it \(bad_verification_code: The code passed is incorrect or expired\); connect it again/);
  for (const secret of [CLIENT_SECRET, "staleCode999", "PRIVATE KEY"]) {
    assert.equal(JSON.stringify(done.body).includes(secret), false, `${secret} reached the answer`);
    assert.equal(lines.some((line) => line.includes(secret)), false, `${secret} reached a log`);
  }
  assert.equal(seen.some((call) => call.host === "api.github.com"), false, "nothing was asked with no token");
  assert.equal(dataObject(w, "pAlice").storage.map.get("connections"), undefined);
});

test("a token endpoint that fails outright, or echoes a secret, is named without it", { skip }, async () => {
  const w = await world();
  withGithubApp(w);
  await withSource(w, w.alice);
  github(w, { trade: () => new Response("oops", { status: 502 }) });
  const failed = await finish(w, w.alice, stateOf(await start(w, w.alice)));
  assert.equal(failed.status, 400);
  assert.match(failed.body.message, /\(GitHub answered 502\)/);

  const v = await world();
  withGithubApp(v);
  await withSource(v, v.alice);
  github(v, { trade: (body) => Response.json({ error: "incorrect_client_credentials", error_description: `secret ${body.client_secret} is wrong`, access_token: 7 }) });
  const echoed = await finish(v, v.alice, stateOf(await start(v, v.alice)));
  assert.equal(echoed.status, 400);
  assert.match(echoed.body.message, /\(incorrect_client_credentials\); connect it again/);
  assert.equal(JSON.stringify(echoed.body).includes(CLIENT_SECRET), false);
  assert.equal(dataObject(v, "pAlice").storage.map.get("connections"), undefined);
});

test("with no https origin the exchange leaves redirect_uri out, and GitHub defaults it", { skip }, async () => {
  const w = await world();
  withGithubApp(w);
  delete w.env.APP_ORIGIN;
  await withSource(w, w.alice);
  const seen = github(w, { trade: (body) => Response.json(body.code === CODE && !("redirect_uri" in body) ? { access_token: USER_TOKEN } : { error: "redirect_uri_mismatch" }) });
  const done = await finish(w, w.alice, stateOf(await start(w, w.alice)));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal("redirect_uri" in seen.find((call) => call.host === "github.com").body, false);
});

test("only an owner starts or finishes it; a pasted key and a source that isn't GitHub are refused", { skip }, async () => {
  const w = await world();
  const { state } = await installed(w);
  assert.equal((await send(w, w.alice, { workspaceId: w.alice.pwid, op: "connect", about: ABOUT, key: "ghp_pastedPersonalToken0000000" })).status, 400);
  assert.equal((await start(w, w.alice, "data/status/about.md")).status, 400);
  assert.equal((await send(w, w.alice, { workspaceId: w.alice.pwid, op: "github_start", about: ABOUT }, { token: w.alice.aiToken })).status, 403);
  await roleOf(w, w.alice, "editor");
  assert.equal((await start(w, w.alice)).status, 403);
  assert.equal((await finish(w, w.alice, state)).status, 403);
  assert.equal((await send(w, w.alice, { workspaceId: w.alice.pwid, op: "github_repos" })).status, 403);
});

test("the owner picks repositories: one the installation lacks is refused, and a run reads only the pick", { skip }, async () => {
  const w = await world();
  const { seen, state } = await installed(w);
  await finish(w, w.alice, state);
  const listed = await send(w, w.alice, { workspaceId: w.alice.pwid, op: "github_repos" });
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.repos.map((repo) => repo.name), ["supa/app", "supa/context"]);
  assert.equal(listed.body.picked, null);
  assert.equal((await send(w, w.alice, { workspaceId: w.alice.pwid, op: "github_repos", set: ["someone/else"] })).status, 400);
  const before = seen.length;
  const picked = await send(w, w.alice, { workspaceId: w.alice.pwid, op: "github_repos", set: ["supa/context"] });
  assert.equal(picked.status, 200, JSON.stringify(picked.body));
  assert.deepEqual(picked.body.picked, ["supa/context"]);
  // The pick queues the source; the alarm runs it, and it reads only the pick.
  await dataObject(w, "pAlice").instance.alarm();
  const read = seen.slice(before).filter((call) => call.path === "/graphql" || call.path.endsWith("/actions/runs"));
  assert.ok(read.length > 0);
  assert.ok(read.every((call) => (call.repo ?? call.path).includes("supa/context")), JSON.stringify(read.map((call) => call.repo ?? call.path)));
});

test("an uninstalled App stops the source at the next hour", { skip }, async () => {
  const w = await world();
  const { ids, state } = await installed(w);
  await finish(w, w.alice, state);
  github(w, { mintStatus: 404 });
  w.clock.now = NOW + SYNC_EVERY_MS;
  await dataObject(w, "pAlice").instance.alarm();
  const source = dataObject(w, "pAlice").storage.map.get("sources")[ids.about];
  assert.equal(source.stopped, true);
  assert.match(source.last.said, /no longer lets Context read/);
});

test("a person who reaches one repository of an installation binds it, and a run reads only that one", { skip }, async () => {
  const w = await world();
  const { ids, seen, state } = await installed(w, { repos: ["acme/public", "acme/secret"], reach: ["acme/public"] });
  const last = await firstRun(w, state);
  assert.equal(last.outcome, "ok", JSON.stringify(last));
  const listed = await send(w, w.alice, { workspaceId: w.alice.pwid, op: "github_repos" });
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.deepEqual(listed.body.repos.map((repo) => repo.name), ["acme/public"]);
  assert.equal((await send(w, w.alice, { workspaceId: w.alice.pwid, op: "github_repos", set: ["acme/secret"] })).status, 400, "the picker can't name the repository out of reach");
  // The run read the reachable repository, and nothing that names the other one reached GitHub.
  assert.ok(seen.some((call) => call.repo === "acme/public"), "the reachable repository was read");
  for (const call of seen) assert.equal(JSON.stringify(call).includes("acme/secret"), false, `${call.path} named acme/secret`);
  assert.equal(w.net.calls.some((url) => url.includes("acme/secret")), false, "a fetch URL named acme/secret");
  assert.equal((await sheet(w.alice, ids.pulls)).rows.some((row) => row.repo === "acme/secret"), false);
});

test("an installation whose repositories the owner can reach none of is refused, and nothing is kept", { skip }, async () => {
  const w = await world();
  withGithubApp(w);
  await withSource(w, w.alice);
  const seen = github(w, { repos: ["acme/secret"], reach: [] });
  const done = await finish(w, w.alice, stateOf(await start(w, w.alice)));
  assert.equal(done.status, 400);
  assert.match(done.body.message, /That GitHub installation has no repository you can read/);
  assert.equal(seen.some((call) => call.path.endsWith("/access_tokens")), false, "no installation token was minted");
  assert.equal(dataObject(w, "pAlice").storage.map.get("connections"), undefined);
});

test("a binding kept before its reach was named reads nothing: the run and the picker say to connect again", { skip }, async () => {
  const w = await world();
  const { ids, seen, state } = await installed(w);
  assert.equal((await finish(w, w.alice, state)).status, 200);
  // The binding as an older build kept it: the installation and its repositories, with no `reach`.
  const object = dataObject(w, "pAlice");
  const connections = object.storage.map.get("connections");
  connections.github = { ...connections.github, sealed: await sealConnection({ installation: INSTALLATION, repos: null }, { secret: SECRET, workspaceId: "pAlice", app: "github" }) };
  object.storage.map.set("connections", connections);
  const before = seen.length;
  const listed = await send(w, w.alice, { workspaceId: w.alice.pwid, op: "github_repos" });
  assert.notEqual(listed.status, 200, JSON.stringify(listed.body));
  assert.match(JSON.stringify(listed.body), /GitHub needs connecting again so Context reads only the repositories you can/);
  await object.instance.alarm();
  const source = object.storage.map.get("sources")[ids.about];
  assert.match(source.last.said, /GitHub needs connecting again/, JSON.stringify(source.last));
  const after = seen.slice(before);
  assert.equal(after.some((call) => call.path === "/graphql" || call.path.includes("/actions/")), false, "a repository was read");
});

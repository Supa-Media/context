import assert from "node:assert/strict";
import test from "node:test";
import { decisionRow } from "../src/projects/decisionPatch.js";
import { decisionWriteback, readDecisionStep } from "../src/projects/decisionWriteback.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";

const path = "projects/orbit/lifecycle.csv";
const session = {
  actorUserId: "u",
  actorClientId: "context_console",
  grantId: "g",
  workspaceId: "ws",
  workspaceSlug: "test",
  role: "owner",
  scope: "private",
  scopes: ["context:read", "context:write", "context:private"],
};
const proposal = { project: "orbit", workspace: "ws", step: "check", decision: "launch", revision: "v1" };
const evidence = "decision-1a2b3c4d-1a2b-4c4d-8e8f-1a2b3c4d5e6f";
const id = "d-" + "b".repeat(64);

function fixture({ graph = null, waiting = "launch", approvers = "launch", loseRace = false, status = null } = {}) {
  let content =
    "id,step,state,owner,waiting_on,approvers,approved,link\n" +
    `check,Review,active,Ops,${waiting},${approvers},,previous\n` +
    "next,Publish,waiting,Ops,,,,\n";
  if (graph) content = graph;
  let version = "v1";
  let writes = 0;
  const store = withPrivacyAuthority(
    {
      actor: { workspaceId: "ws", userId: "u", clientId: "context_console", grantId: "g" },
      async head(key) {
        if (status && key === "projects/orbit/about.md") return { etag: "front", size: 32 };
        return key === path ? { etag: version, size: content.length } : null;
      },
      async get(key) {
        if (status && key === "projects/orbit/about.md") {
          const body = `---\nstatus: ${status}\n---\n`;
          return { etag: "front", text: async () => body, size: body.length };
        }
        return key === path ? { etag: version, text: async () => content, size: content.length } : null;
      },
      async put(key, next, options) {
        if (key !== path) return { etag: "aux" };
        assert.equal(options?.onlyIf?.etagMatches, version);
        if (loseRace) return null;
        content = next;
        version = "v2";
        writes += 1;
        return { etag: version };
      },
    },
    { rules: { etag: "acl", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] } },
  );
  return {
    store,
    content: () => content,
    writes: () => writes,
    edit: (change) => {
      content = change(content);
      version = "v3";
    },
  };
}

test("checks the active gate and saves once across retries", async () => {
  const { store, content, writes } = fixture();
  const input = { store, session, proposal, evidence, id };
  assert.deepEqual(await readDecisionStep({ store, session, ...proposal }), {
    revision: "v1",
    owner: "Ops",
    subject: "Review",
    evidence: "previous",
  });
  const first = await decisionWriteback(input);
  assert.deepEqual(first.resume, { owner: "Ops", key: evidence });
  assert.deepEqual((await decisionWriteback(input)).resume, first.resume);
  assert.equal(writes(), 1);
  assert.match(content(), /Review,active,Ops,,launch,launch,/);
  assert.match(content(), /next,Publish,waiting,Ops,,,,/);
  const { head, target } = decisionRow(content(), proposal.step);
  assert.deepEqual(target.cells[head.indexOf("link")].split("\n"), [
    "previous",
    evidence + " resume=Ops",
    `Read decision feedback with manage {"action":"project_authority","args":{"action":"read","id":"${id}"}}`,
  ]);
});

test("a retry honors a pre-existing receipt without rewriting the sheet", async () => {
  const { store, content, writes } = fixture();
  const legacy = { store, session, proposal, evidence };
  const first = await decisionWriteback(legacy);
  const previous = content();
  assert.doesNotMatch(previous, /Read decision feedback/);
  assert.deepEqual(await decisionWriteback({ ...legacy, id }), first);
  assert.equal(content(), previous);
  assert.equal(writes(), 1);
});

test("an invalid feedback ID cannot inject a lifecycle line or alter the sheet", async () => {
  const { store, writes } = fixture();
  await assert.rejects(
    decisionWriteback({ store, session, proposal, evidence, id: id + "\nQA approved" }),
    /Invalid lifecycle decision feedback ID/,
  );
  assert.equal(writes(), 0);
});

test("preserves other waits and approvals, with no resume", async () => {
  const { store, content } = fixture({ waiting: "Design", approvers: "launch; QA" });
  assert.equal((await decisionWriteback({ store, session, proposal, evidence })).resume, null);
  assert.match(content(), /active,Ops,Design,launch; QA,launch,/);
});

test("an already clear waiting_on permits resume if all approvals are present", async () => {
  const { store } = fixture({ waiting: "" });
  assert.equal((await decisionWriteback({ store, session, proposal, evidence })).resume.owner, "Ops");
});

test("refuses stale versions and lost races", async () => {
  const { store, writes } = fixture({ loseRace: true });
  await assert.rejects(
    decisionWriteback({ store, session, proposal: { ...proposal, revision: "stale" }, evidence }),
    /etag/,
  );
  await assert.rejects(decisionWriteback({ store, session, proposal, evidence }), /conflict/);
  assert.equal(writes(), 0);
});

test("a retry suppresses a wake if the sheet acquired a dependency or changed owner", async () => {
  const changes = [
    (csv) => csv.replace("active,Ops,", "active,New Owner,"),
    (csv) => csv.replace("active,Ops,,", "active,Ops,Security,"),
    (csv) => csv.replace("active,Ops,,launch,", "active,Ops,,launch; QA,"),
    (csv) => csv.replace("active,Ops,", "done,Ops,"),
    (csv) => csv.replace(",launch,launch,", ",launch,,"),
  ];
  for (const change of changes) {
    const { store, edit, writes } = fixture();
    const input = { store, session, proposal, evidence };
    assert.equal((await decisionWriteback(input)).resume.owner, "Ops");
    edit(change);
    assert.equal((await decisionWriteback(input)).resume, null);
    assert.equal(writes(), 1);
  }
});

test("write scope and an explicitly named approver are required", async () => {
  const { store, writes } = fixture({ approvers: "QA" });
  const input = { store, session, proposal, evidence };
  await assert.rejects(decisionWriteback(input), /explicit active lifecycle gate/);
  await assert.rejects(
    decisionWriteback({
      ...input,
      session: { ...session, scopes: ["context:read"] },
    }),
    /access refused/,
  );
  assert.equal(writes(), 0);
});

test("a legacy sheet without waiting_on clears its named gate and retries without adding a column", async () => {
  const { store, edit, writes, content } = fixture({ waiting: "" });
  edit((csv) => csv
    .replace(",waiting_on", "")
    .replace("active,Ops,,launch", "active,Ops,launch")
    .replace("waiting,Ops,,,,", "waiting,Ops,,,"));
  const input = { store, session, proposal: { ...proposal, revision: "v3" }, evidence };
  assert.equal((await decisionWriteback(input)).resume.owner, "Ops");
  assert.equal((await decisionWriteback(input)).resume.owner, "Ops");
  assert.equal(writes(), 1);
  assert.match(content(), /^id,step,state,owner,approvers,approved,link(,by,at)?\n/);
  assert.doesNotMatch(content().split("\n")[0], /waiting_on/);
  assert.match(content(), /active,Ops,launch,launch,/);
  edit((csv) => csv.replace("active,Ops,launch,launch,", "active,Ops,launch,launch,extra,"));
  await assert.rejects(decisionWriteback(input), /Malformed/);
});

test("failed verification rejects a pending decision and suppresses a previously saved resume", async () => {
  const failVerification = (csv) =>
    csv.replace(",state,owner", ",type,state,owner")
      .replace("Review,active,Ops", "Review,verification,failed,Ops")
      .replace("Publish,waiting,Ops", "Publish,blocking,waiting,Ops");

  const failed = fixture();
  failed.edit(failVerification);
  await assert.rejects(readDecisionStep({ store: failed.store, session, ...proposal }), /requires repair/);
  await assert.rejects(
    decisionWriteback({ store: failed.store, session, proposal: { ...proposal, revision: "v3" }, evidence }),
    /requires repair/,
  );
  assert.equal(failed.writes(), 0);

  const previouslyApproved = fixture();
  const input = { store: previouslyApproved.store, session, proposal, evidence };
  assert.equal((await decisionWriteback(input)).resume.owner, "Ops");
  previouslyApproved.edit(failVerification);
  assert.equal((await decisionWriteback(input)).resume, null);
  assert.equal(previouslyApproved.writes(), 1);
});

test("project deferral stops decision review and delivery even with an active sheet", async () => {
  for (const status of ["deferred", "Parked"]) {
    const { store, writes } = fixture({ status });
    await assert.rejects(readDecisionStep({ store, session, ...proposal }), /sheet unavailable/);
    await assert.rejects(decisionWriteback({ store, session, proposal, evidence }), /sheet unavailable/);
    assert.equal(writes(), 0);
  }
  const resumed = fixture({ status: "in progress" });
  assert.equal((await readDecisionStep({ store: resumed.store, session, ...proposal })).revision, "v1");
});

test("only an explicit graph policy decision accepts a verified quorum receipt", async () => {
  const graph = [
    "id,step,type,assignee,estimate_min,state,depends_on,blocked_by,done_when,instructions,evidence",
    "prep,Prepare,work,builder,10,done,,,Ready,,prep.md",
    "check,Launch,decision,builder,5,waiting,prep,,Approved,policy: launch,previous",
  ].join("\n");
  const { store, content, writes } = fixture({ graph });
  assert.equal((await readDecisionStep({ store, session, ...proposal })).subject, "Launch");
  const write = { store, session, proposal, evidence, id };
  assert.equal((await decisionWriteback(write)).resume, null);
  assert.match(content(), /,done,prep,,Approved,policy: launch,"previous/);
  assert.ok(content().includes(evidence));
  assert.equal((await decisionWriteback(write)).resume, null);
  assert.equal(writes(), 1);
  for (const invalid of [graph.replace("decision,builder", "decision,@sam"), graph.replace("policy: launch", "policy: draft"),
    graph.replace("prep,,Approved", "prep,Held,Approved"), graph.replace("10,done", "10,active")]) {
    const target = fixture({ graph: invalid });
    await assert.rejects(decisionWriteback({ ...write, store: target.store }));
    assert.equal(target.writes(), 0);
  }
});

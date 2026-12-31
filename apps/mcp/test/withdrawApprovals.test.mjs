import { test } from "node:test";
import assert from "node:assert/strict";
import { projectsNamed } from "../src/projects/object/projectsNamed.js";
import { approvalTarget } from "../src/workspaceStore/asks/finishedWork.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";
import { closedPulls } from "../src/asks/withdrawPull.js";
import { askPolicyOf, askRefusal } from "../src/asks/askPolicy.js";

test("only one unambiguous allowed repo and a later GitHub closure qualify", async () => {
  const read = async name => name === "a/app#42" ? { closedAt: 12 } : null;
  const candidate = { at: 11, pulls: ["app#42"] };
  assert.equal(await closedPulls(candidate, ["a/app"], read), "app#42");
  assert.equal(await closedPulls(candidate, ["a/app", "b/app"], read), null);
  assert.equal(await closedPulls(candidate, [], read), null);
  assert.equal(await closedPulls({ ...candidate, at: 12 }, ["a/app"], read), null);
  assert.equal(await closedPulls({ ...candidate, pulls: ["app#42", "app#43"] }, ["a/app"], read), null);
});

test("withdrawal is limited to mail and never gives an answer, vote or another person's authority", () => {
  const policy = askPolicyOf({ policy: "asks", approvals_closed_by: ["asker", "person_asked"] });
  const chart = { seats: [{ kind: "human", id: "pos-1", actor: "n", handle: "@n" }], delegates: [{ seat: "pos-1", bot: "atlas" }] };
  const judge = (ask, actor) => askRefusal(policy, chart, { source: "mail", approval: true, owedBy: "@n", ...ask }, { op: "close", bot: "atlas", withdrawal: true, ...actor });
  assert.equal(judge(), null);
  assert.equal(judge({ from: "role:pos-1", owedBy: "x" }), null);
  assert.ok(judge({ owedBy: "@other" }));
  assert.ok(judge({ source: "review" }));
  assert.ok(judge({}, { op: "answer" }));
  assert.ok(judge({}, { withdrawal: false }));
  assert.ok(judge({}, { bot: "birch" }));
});

test("only the person can opt their current EA in and revoke it", async () => {
  const links = [{ from: "pos-2", to: "pos-1", areas: [], actions: [], exclusions: [], expiresAt: null, powers: ["mail"], grantedBy: "pos-1" }];
  const w = await actWorld({ links, settings: { CONTEXT_FOUR_MESSAGES: "on" } });
  const change = (who, on, from) => w.tool(who, "asks", { context: "@team", op: "teach", on, withdrawals: from ?? "atlas" });
  await w.bind("kim", "atlas");
  assert.ok((await change("kimAi", true, "atlas")).isError);
  assert.ok((await change("noraAi", true, "birch")).isError);
  const yes = await change("noraAi", true, "atlas");
  assert.equal(yes.isError, false, yes.text);
  assert.equal(JSON.parse(yes.text).on, true);
  await w.put("organization/policies/company/asks.md", "---\npolicy: asks\nenforced: true\napprovals_closed_by: [person_asked, asker]\n---\n");
  const path = "inbox/mail/direct/pos-1--pos-3.md";
  await w.put(path, mailNote("Review", [{ at: new Date(Date.now() - 60000).toISOString(), from: "birch", to: "role:pos-1", text: "[topic: Review] Ready?", mailKind: "ask", approval: true }]));
  const tool = (who, args) => w.tool(who, "asks", { context: "@team", ...args });
  const listed = await tool("noraAi", { op: "list" });
  const request = JSON.parse(listed.text).you.find(item => item.approval);
  assert.ok(request);
  const closed = await tool("kimAi", { op: "close", asks: [request.ask], reason: "Superseded" });
  assert.equal(JSON.parse(closed.text.split("\n")[0]).results[0].outcome, "closed", closed.text);
  assert.match(w.textAt(path), /Closed without an answer/);
  const off = await change("noraAi", false);
  assert.equal(off.isError, false, off.text);
  assert.equal(JSON.parse(off.text).on, false);
  assert.deepEqual(w.team.sql.exec("SELECT person FROM ws_ask_delegates").toArray(), []);
});

test("only unambiguous subjects are eligible", () => {
  const target = (topic) => approvalTarget(topic, (words) => projectsNamed(words).ids);
  for (const topic of ["Review app#42 and release ORG-1", "ORG-1: approve app#42", "Follow-up after app#42", "Approve app#42 and #43", "OTHER-1 and OTHER-2", "New ask about OTHER-1", "Review #42"]) assert.equal(target(topic), null);
  assert.deepEqual(target("OTHER-1: approve the brief"), { project: "OTHER-1" });
  assert.deepEqual(target("Review app#42: example"), { pull: "app#42" });
  assert.deepEqual(target("Approval for https://github.com/company/app/pull/42"), { pull: "company/app#42" });
});

test("an opted-in interactive grant can withdraw only after escalation and loses access on revocation", async () => {
  const w = await actWorld({ builderParent: "pos-1", settings: { CONTEXT_FOUR_MESSAGES: "on" } });
  await w.put("organization/policies/company/asks.md", "---\npolicy: asks\nenforced: true\napprovals_closed_by: [person_asked, asker]\nescalation_withdrawals: true\n---\n");
  const path = "inbox/mail/direct/pos-2--pos-3.md";
  const request = (topic, hours) => ({ at: new Date(Date.now() - hours * 3600000).toISOString(), from: "birch", to: "role:pos-2", text: "[topic: " + topic + "] Ready?", mailKind: "ask", approval: true });
  await w.put(path, mailNote("Review", [request("First", 50), request("Second", 48), request("Recent", 1)]));
  const tool = async args => JSON.parse((await w.tool("noraAi", "asks", { context: "@team", ...args })).text.split("\n")[0]);
  const listed = await tool({ op: "list" });
  const items = [...listed.you, ...listed.directs, ...listed.team];
  const close = async topic => (await tool({ op: "close", asks: [items.find(x => x.topic === topic).ask], reason: "Superseded" })).results[0].outcome;
  const allow = on => tool({ op: "teach", withdrawals: "@connection", on });
  assert.equal(await close("First"), "refused");
  assert.equal((await allow(true)).on, true);
  assert.equal(await close("Recent"), "refused");
  assert.equal(await close("First"), "closed");
  assert.match(w.textAt(path), /Closed without an answer/);
  assert.equal((await allow(false)).on, false);
  assert.equal(await close("Second"), "refused");
});

test("the person's own delegated bot also works before chart grants are in use", async () => {
  const w = await actWorld({ founderHandle: "@nora", settings: { CONTEXT_DELEGATE_SEAT: "on" } });
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  await w.put("areas/people/nora.md", '---\nkind: person\nholder: "@nora"\ndelegate: Atlas\n---\n');
  const consent = withdrawals => w.tool("noraAi", "asks", { context: "@team", op: "teach", on: true, withdrawals });
  assert.ok((await consent("birch")).isError);
  const granted = await consent("atlas");
  assert.equal(granted.isError, false, granted.text);
  assert.equal(JSON.parse(granted.text).bot, "atlas");
});

test("an expired chart grant cannot fall back to a person card", async () => {
  const links = [{ from: "pos-2", to: "pos-1", areas: [], actions: [], exclusions: [], expiresAt: 1, powers: ["mail"], grantedBy: "pos-1" }];
  const w = await actWorld({ links, founderHandle: "@nora", settings: { CONTEXT_DELEGATE_SEAT: "on" } });
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  await w.put("areas/people/nora.md", '---\nkind: person\nholder: "@nora"\ndelegate: Atlas\n---\n');
  assert.ok((await w.tool("noraAi", "asks", { context: "@team", op: "teach", on: true, withdrawals: "atlas" })).isError);
});

test("a delegate's second role outside the reporting line cannot select or displace the EA seat", async () => {
  for (const parent of ["pos-1", "pos-3"]) {
    const w = await actWorld({ builderParent: "pos-1", founderHandle: "@nora", settings: { CONTEXT_DELEGATE_SEAT: "on" } });
    await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
    await w.put("areas/people/nora.md", '---\nkind: person\nholder: "@nora"\ndelegate: Atlas\n---\n');
    await w.put("organization/positions/other/about.md", `---\nkind: bot\npos: 4\nactor: atlas\nreports_to: ${parent}\ntitle: Other\n---\n`);
    const answer = await w.tool("noraAi", "asks", { context: "@team", op: "teach", on: true, withdrawals: "atlas" });
    assert.equal(answer.isError, parent === "pos-1", answer.text);
    if (parent === "pos-1") assert.match(answer.text, /unique direct reporting line/);
    assert.deepEqual(w.team.sql.exec("SELECT assistant FROM ws_ask_delegates").toArray().map(s => s.assistant), parent === "pos-1" ? [] : ["pos-2"]);
  }
});

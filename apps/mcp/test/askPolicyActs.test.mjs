// Approvals and the asks policy against real workspace objects, the gateway's own session and mail tool
// (`mailActWorld.mjs`, SUPA-292). Invented people, bots and mail only.
// Sabotage: return null from `mailAskRefusal` and "the older close" fails; return false from `isApproval` and the rest do.
import assert from "node:assert/strict";
import { test } from "node:test";
import mail from "../../../packages/shared/src/mail.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { toolAsks } from "../src/tools/asks.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const POLICY = "organization/policies/company/asks.md";
const FRONT = "---\npolicy: asks\nenforced: true\nwho_can_close: [editors]\nreason_required: true\nwho_can_reopen: [editors]\napprovals_closed_by: [person_asked, asker]\n---\n\n# Who can close an ask\n";

/** Atlas asks Nora's position: an approval, or a plain ask. */
async function world({ approval = true, policy = FRONT } = {}) {
  const w = await actWorld();
  await w.put("areas/about.md", "---\nrole: areas\n---\n\n# Areas\n");
  if (policy !== null) await w.put(POLICY, policy);
  await w.put(PAIR, mailNote("Founder and Builder", [{ at: new Date(Date.now() - 600_000).toISOString(), from: "atlas", to: "role:pos-1", text: "[topic: Budget] Can I spend it?", mailKind: "ask", approval }]));
  const thread = threads.threadsOf(mail.parseMail(w.textAt(PAIR)).events)[0];
  return { ...w, id: `${w.idAt(PAIR)}:${thread.id}`, state: () => threads.threadsOf(mail.parseMail(w.textAt(PAIR)).events)[0].state };
}
const close = async (w, who, reason = "Not needed") => (await w.act(who, { closeAsks: { asks: [`wait-${w.id}`], reason } })).results[0];

test("the tag: an approval is an ask whose text says so after its topic, and only the send can put it there", () => {
  const text = mailNote("x", [{ at: "2026-12-22T10:00:00.000Z", from: "atlas", to: "role:pos-1", text: "[topic: Budget] Can I?", mailKind: "ask", approval: true, also: ["role:pos-3"] }]);
  const [line] = mail.parseMail(text).events;
  assert.equal(line.text, "[topic: Budget] [also: role:pos-3] [approval] Can I?");
  assert.deepEqual([line.approval, line.topic, line.also], [true, "Budget", ["role:pos-3"]]);
  const entry = { kind: "mail", at: "2026-12-22T10:00:00.000Z", from: "atlas", to: "role:pos-1" };
  assert.match(mail.appendMail("", { ...entry, text: "[approval] Yes", mailKind: "ask" }).error, /mail\.approval/);
  assert.match(mail.appendMail("", { ...entry, text: "Shipped", mailKind: "note", approval: true }).error, /kind "ask"/);
  assert.equal(mail.approvalOf("I need [approval] for this"), false);
});

test("the Asks list says which asks are approvals", async () => {
  for (const approval of [true, false]) {
    const w = await world({ approval });
    const answer = await w.page("nora", { ask: "asks" });
    assert.deepEqual(answer.you.map((each) => [each.topic, each.approval]), [["Budget", approval]], JSON.stringify(answer));
  }
});

test("someone else can't close an approval; the person it's on can, and the line says it was no answer", async () => {
  const w = await world();
  const before = w.textAt(PAIR);
  const no = await close(w, "kim");
  assert.equal(no.outcome, "refused");
  assert.match(no.problem, /approval, so only the person it's on or whoever asked can close it/);
  assert.equal(w.textAt(PAIR), before);
  assert.equal((await close(w, "nora")).outcome, "closed");
  assert.equal(w.lines(PAIR).at(-1).text, "Closed without an answer: Not needed");
});

test("the older close, by the thread's id, is held to the same policy", async () => {
  const w = await world();
  const no = await w.act("kim", { close: w.id });
  assert.notEqual(no.status, 200, JSON.stringify(no));
  assert.equal(w.state(), "waiting");
  assert.equal(no.problem, "This ask is an approval, so only the person it's on or whoever asked can close it. Leave it open, or ask one of them to close it.");
  // Nora's own Close button gives no reason, and still works.
  assert.equal((await w.act("nora", { close: w.id })).status, 200);
  assert.equal(w.state(), "closed");
});

test("an ordinary ask, and an approval where no policy is in place, close as before", async () => {
  assert.equal((await close(await world({ approval: false }), "kim")).outcome, "closed");
  assert.equal((await close(await world({ policy: null }), "kim")).outcome, "closed");
  assert.equal((await close(await world({ policy: FRONT.replace("enforced: true", "enforced: false") }), "kim")).outcome, "closed");
});

test("leaving an ask for its person needs a reason only where the policy says so", async () => {
  const leave = (w, why) => w.called("nora", {}, (_request, store, session) =>
    toolAsks(store, session.scope, {}, {}, { op: "leave", asks: [`wait-${w.id}`], seen: Date.now(), ...(why === undefined ? {} : { why }) }, session));
  const said = (answer) => answer.content[0].text;
  const w = await world({ policy: FRONT.replace("reason_required", "left_for_you_needs_reason: true\nreason_required") });
  const no = await leave(w);
  assert.equal(no.isError, true, said(no));
  assert.match(said(no), /needs a reason.*left_for_you_needs_reason/);
  assert.match(said(await leave(w, "  ")), /needs a reason/);
  assert.doesNotMatch(said(await leave(w, "Needs your budget call")), /needs a reason/);
  assert.notEqual((await leave(w, "Needs your budget call")).isError, true);
  assert.notEqual((await leave(await world())).isError, true);
});

test("a list with nothing on the caller names the other shared workspaces, and one with asks doesn't", async () => {
  const w = await world();
  const list = async (who, args = {}) =>
    JSON.parse((await w.called(who, {}, (_request, store, session) => {
      store.contexts = [{ name: "@team", kind: "shared", current: true }, { name: "@kim", kind: "personal", current: false }, { name: "@garden", kind: "shared", current: false }];
      return toolAsks(store, "private", [], new Map(), { op: "list", ...args }, session);
    })).content[0].text);
  const kim = await list("kim");
  assert.deepEqual([kim.counts.you, kim.elsewhere], [0, ["@garden"]]);
  assert.equal("elsewhere" in (await list("nora")), false);
  const another = await list("kim", { for: "pos-1" });
  assert.equal("counts" in another, false);
  assert.equal("elsewhere" in another, false);
  assert.deepEqual(another.you.map((each) => each.topic), ["Budget"]);
});

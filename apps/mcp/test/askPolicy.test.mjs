// Who may close, answer or reopen an ask (`src/asks/askPolicy.js`, decided 2026-12-22). Invented positions, people and
// bots only. Sabotage: return null from `askRefusal` and every refusal below fails; drop the `enforced` check in
// `refuse` and the advisory test fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ASK_POLICY_PATHS, askPolicyOf, askRefusal, mailAskRefusal, readAskPolicy } from "../src/asks/askPolicy.js";

const seat = (id, actor, parent, kind = "bot", aliases = []) => ({ id, kind, actor, parent, areas: [], aliases });
// Lee (a person) leads. Atlas is under Lee, Wren under Atlas. Quill is Lee's assistant. Rook is Atlas's peer.
const CHART = {
  ok: true,
  seats: [
    seat("pos-1", "acct-lee", null, "human", ["company-lead"]),
    seat("pos-2", "atlas", "pos-1", "bot", ["cto"]),
    seat("pos-3", "wren", "pos-2"),
    seat("pos-4", "quill", "pos-1"),
    seat("pos-5", "rook", "pos-1"),
  ],
  links: [{ from: "pos-4", to: "pos-1", areas: [], actions: [], exclusions: [], expiresAt: null, powers: ["obligations"], grantedBy: "pos-1" }],
};
const FRONT = {
  policy: "asks", enforced: true, who_can_close: ["editors"], reason_required: true, who_can_reopen: ["editors"],
  approvals_closed_by: ["person_asked", "asker"], left_for_you_needs_reason: true,
};
const ASK = { from: "role:pos-3", owedBy: "acct-lee", position: "pos-1", approval: false };
const bot = (name, op = "close", reason = "Handled another way") => ({ op, bot: name, person: "acct-lee", reason });
const LEE = { op: "close", bot: null, person: "acct-lee", reason: "Done" };
const judge = (front, ask, actor, chart = CHART) => askRefusal(askPolicyOf({ ...FRONT, ...front }), chart, { ...ASK, ...ask }, actor)?.setting ?? null;

const storeWith = (front, extra = {}) => ({
  treeFacts: async ({ paths }) => ({ served: true, props: front && paths.includes(ASK_POLICY_PATHS[0]) ? [{ path: ASK_POLICY_PATHS[0], props: JSON.stringify({ properties: front, inlineTags: [] }) }] : [] }),
  objectBots: { position: async () => CHART },
  ...extra,
});

test("no policy note, or a note of another kind, refuses nothing", async () => {
  for (const front of [null, { policy: "mail_reach", enforced: true }, { title: "Asks" }]) {
    const { refuse } = await readAskPolicy(storeWith(front));
    assert.equal(refuse({ ...ASK, approval: true }, bot("rook", "close", null)), null);
  }
});

test("the open default: the asker, a manager, the assistant and a bystander may all close an ordinary ask", () => {
  for (const name of ["wren", "atlas", "quill", "rook"]) assert.equal(judge({}, {}, bot(name)), null, name);
  assert.equal(judge({}, {}, LEE), null);
});

test("a close needs a reason only where the note says so; a reopen and an answer do not", () => {
  assert.equal(judge({}, {}, bot("quill", "close", "  ")), "reason_required");
  assert.equal(judge({ reason_required: false }, {}, bot("quill", "close", null)), null);
  assert.equal(judge({}, {}, bot("wren", "reopen", null)), null);
  assert.equal(judge({}, {}, bot("quill", "answer", null)), null);
});

test("an approval closes only by the person it's on or whoever asked", () => {
  const approval = { approval: true };
  for (const name of ["atlas", "quill", "rook"]) assert.equal(judge({}, approval, bot(name)), "approvals_closed_by", name);
  assert.equal(judge({}, approval, bot("wren")), null);
  assert.equal(judge({}, approval, LEE), null);
  // A person is known by handle where mail names them so.
  assert.equal(judge({}, { ...approval, from: "@sam" }, { op: "close", bot: null, person: "acct-sam", names: ["@sam"], reason: "Mine" }), null);
  // A bot acting for Lee is judged as the bot, and an answer that would clear the ask is held to the same list.
  assert.equal(judge({}, approval, bot("quill", "answer")), "approvals_closed_by");
  assert.equal(judge({ approvals_closed_by: ["person_asked", "assistants"] }, approval, bot("quill")), null);
  assert.equal(judge({ approvals_closed_by: undefined }, approval, bot("rook")), null);
});

test("leaving an ask to its person needs a reason where the note says so", () => {
  assert.equal(judge({}, {}, bot("quill", "leave", null)), "left_for_you_needs_reason");
  assert.equal(judge({}, {}, bot("quill", "leave", "Yours to weigh")), null);
  assert.equal(judge({ left_for_you_needs_reason: false }, {}, bot("quill", "leave", null)), null);
});

test("a narrower list: managers and assistants are read from the chart", () => {
  const front = { who_can_close: ["asker", "managers", "assistants"] };
  assert.equal(judge(front, {}, bot("wren")), null);
  assert.equal(judge(front, {}, bot("atlas")), null);
  assert.equal(judge(front, {}, bot("quill")), null);
  assert.equal(judge(front, {}, bot("rook")), "who_can_close");
  assert.equal(judge({ who_can_reopen: ["asker"] }, {}, bot("rook", "reopen")), "who_can_reopen");
});

test("a typo never opens an approval up", () => {
  assert.equal(judge({ approvals_closed_by: ["editor"] }, { approval: true }, bot("rook")), "approvals_closed_by");
});

test("read from the workspace: refuses in words that name the note and nobody's account, and only when enforced", async () => {
  const { refuse } = await readAskPolicy(storeWith(FRONT));
  const said = refuse({ ...ASK, approval: true }, bot("rook"));
  assert.match(said, /^This ask is an approval, so only the person it's on or whoever asked can close it.*company\/asks\.md: approvals_closed_by/);
  assert.doesNotMatch(said, /acct-/);
  assert.equal(refuse(ASK, bot("rook")), null);
  const advisory = await readAskPolicy(storeWith({ ...FRONT, enforced: "advisory" }));
  assert.equal(advisory.refuse({ ...ASK, approval: true }, bot("rook")), null);
});

test("a policy that can't be read holds approvals and nothing else", async () => {
  const { refuse } = await readAskPolicy(storeWith(FRONT, { treeFacts: async () => { throw new Error("down"); } }));
  assert.match(refuse({ ...ASK, approval: true }, bot("rook")), /couldn't be read/);
  assert.equal(refuse({ ...ASK, approval: true }, LEE), null);
  assert.equal(refuse(ASK, bot("rook")), null);
});

test("mail sent the usual way: a close, and an assistant's reply to an approval, are judged; other lines are not", async () => {
  const store = storeWith(FRONT);
  const at = "2026-12-22T10:00:00.000Z";
  const line = (text, mailKind = "ask") => ({ kind: "mail", at, from: "wren", to: "role:pos-1", mailKind, text, replyTo: null, ...(text.includes("[approval]") ? { approval: true } : {}) });
  const send = (opener, name, mailKind, reason) => mailAskRefusal(store, { events: [opener], root: at, mailKind, reason, actor: { bot: name, person: "acct-lee", names: [] } });
  const approval = line("[topic: Launch] [approval] Can we ship?");
  assert.match(await send(approval, "rook", "close", "Done"), /^refused: This ask is an approval/);
  assert.match(await send(approval, "quill", "note"), /can answer it/);
  assert.equal(await send(approval, "rook", "note"), null);
  assert.equal(await send(approval, "quill", "ack"), null);
  assert.equal(await send(approval, "wren", "close", "Dropped"), null);
  const plain = line("[topic: Launch] Which day?");
  assert.equal(await send(plain, "quill", "note"), null);
  assert.match(await send(plain, "rook", "close"), /reason_required/);
  // An FYI thread asks nothing, so nothing about it is judged.
  assert.equal(await send(line("[topic: Launch] Shipped", "note"), "rook", "close"), null);
});

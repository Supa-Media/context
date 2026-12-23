// Who may close, answer or reopen an ask (`src/asks/askPolicy.js`, Seyi 2026-12-22). Invented positions, people and
// bots only. Sabotage: return null from `askRefusal` and every refusal below fails; drop the `enforced` check in
// `refuse` and the advisory test fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ASK_MARKS, ASK_POLICY_PATHS, askPolicyOf, askRefusal, readAskPolicy } from "../src/asks/askPolicy.js";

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
  protected: [...ASK_MARKS], protected_closed_by: ["person_asked", "asker"],
};
const ASK = { from: "role:pos-3", owedBy: "acct-lee", position: "pos-1", mark: null };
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
    assert.equal(refuse({ ...ASK, mark: "hold" }, bot("rook", "close", null)), null);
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

test("a marked ask closes only by the person it's on or whoever raised it, for every mark", () => {
  for (const mark of ASK_MARKS) {
    for (const name of ["atlas", "quill", "rook"]) assert.equal(judge({}, { mark }, bot(name)), "protected", `${name} ${mark}`);
    assert.equal(judge({}, { mark }, bot("wren")), null);
    assert.equal(judge({}, { mark }, LEE), null);
  }
  // A bot acting for Lee is judged as the bot, and an answer that would clear the ask is held to the same list.
  assert.equal(judge({}, { mark: "spending" }, bot("quill", "answer")), "protected");
  assert.equal(judge({ protected_closed_by: ["person_asked", "assistants"] }, { mark: "spending" }, bot("quill")), null);
  assert.equal(judge({ protected: ["hold"] }, { mark: "spending" }, bot("rook")), null);
});

test("a narrower list: managers and assistants are read from the chart", () => {
  const front = { who_can_close: ["asker", "managers", "assistants"] };
  assert.equal(judge(front, {}, bot("wren")), null);
  assert.equal(judge(front, {}, bot("atlas")), null);
  assert.equal(judge(front, {}, bot("quill")), null);
  assert.equal(judge(front, {}, bot("rook")), "who_can_close");
  assert.equal(judge({ who_can_reopen: ["asker"] }, {}, bot("rook", "reopen")), "who_can_reopen");
});

test("a typo never opens a protected ask up", () => {
  assert.equal(judge({ protected: ["saftey"] }, { mark: "safety" }, bot("rook")), "protected");
  assert.equal(judge({ protected_closed_by: ["editor"] }, { mark: "safety" }, bot("rook")), "protected");
});

test("read from the workspace: refuses in words that name the note and nobody's account, and only when enforced", async () => {
  const { refuse } = await readAskPolicy(storeWith(FRONT));
  const said = refuse({ ...ASK, mark: "hold" }, bot("rook"));
  assert.match(said, /^refused: this ask is a HOLD, so only the person it's on or whoever asked can close it.*company\/asks\.md, protected/);
  assert.doesNotMatch(said, /acct-/);
  assert.equal(refuse(ASK, bot("rook")), null);
  const advisory = await readAskPolicy(storeWith({ ...FRONT, enforced: "advisory" }));
  assert.equal(advisory.refuse({ ...ASK, mark: "hold" }, bot("rook")), null);
});

test("a policy that can't be read holds marked asks and nothing else", async () => {
  const { refuse } = await readAskPolicy(storeWith(FRONT, { treeFacts: async () => { throw new Error("down"); } }));
  assert.match(refuse({ ...ASK, mark: "privacy" }, bot("rook")), /couldn't be read/);
  assert.equal(refuse({ ...ASK, mark: "privacy" }, LEE), null);
  assert.equal(refuse(ASK, bot("rook")), null);
});

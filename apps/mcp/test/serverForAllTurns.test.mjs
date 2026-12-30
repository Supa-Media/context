/**
 * A colleague's bot on Tex, on a server kept for every bot of its workspace (SUPA-316,
 * docs/decisions/app-and-console/server-boxes.md): its own turns and its helpers start there once its own person approved
 * it, with `only_my_computers` on. The attacks: a laptop lent to every bot, a server kept for its owner's own, a card that
 * says "any", the server owner's approval in place of the bot's person's, and a body that names the server for a card that doesn't.
 *
 * Kim owns the server; the bot is Nora's. Every value is synthetic.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { forgetPlaces } from "../src/botRunner/texBotCard.js";
import { approve, NODE_FACTS, onComputer, setup, turnBot, turnOf } from "./machineBotHelpersWorld.mjs";
import { KIM, NORA } from "./texBotWorld.mjs";

beforeEach(forgetPlaces);

const BOXES = { ...NODE_FACTS, sizedRuns: true, environments: true, memoryMb: 128 * 1024, cores: 16 };
const FOR_ALL = { bots: "workspace", dedicated: true };
const CARD = { computer: "mac_kim", only_my_computers: "on" };
const office = async ({ lines = CARD, kim = FOR_ALL, facts = BOXES, approved = true } = {}) => {
  const s = await setup({ notes: { "bots/nora/ledger/about.md": onComputer(lines) }, kim, facts });
  return approved ? await approve(s, "ledger") : s;
};
const room = (s, more = {}) => s.w.call("ws.machine.forBot", { bot: { ownerId: NORA, name: "ledger" }, machineId: "mac_kim", tool: "claude", onlyOwn: true, kind: "turn", ...more });

test("a colleague's bot answers and starts helpers on the server its card names, held to their own computers or not", async () => {
  for (const only_my_computers of ["on", "off"]) {
    const s = await office({ lines: { ...CARD, only_my_computers } });
    const turn = await s.ask("assign", turnOf({ machineId: "mac_kim" }), turnBot());
    assert.deepEqual([turn.ok, turn.machineId], [true, "mac_kim"], JSON.stringify(turn));
    const helper = await s.ask("assign", s.helper({ machineId: "mac_kim" }));
    assert.deepEqual([helper.ok, helper.machineId], [true, "mac_kim"], JSON.stringify(helper));
    assert.deepEqual([s.sent().length, s.sent("mac_kim").length], [0, 2]);
  }
});

test("it is told of the server's room, so its messages wait for a place there, and offered it for its threads", async () => {
  const s = await office();
  assert.deepEqual((await room(s)).machines.map(({ id }) => id), ["mac_kim"]);
  const listed = await s.w.call("ws.machine.runners", { bot: { ownerId: NORA, name: "ledger" }, machineId: "mac_kim" });
  assert.deepEqual(listed.runners.map(({ computer, mine }) => [computer, mine]), [["mac_kim", true]]);
});

test("ATTACK: only its own person's approval starts it there, never the server owner's", async () => {
  const s = await office({ approved: false });
  const start = () => s.ask("assign", turnOf({ machineId: "mac_kim" }), turnBot());
  assert.equal((await start()).code, "loginApproval");
  s.w.machines.logins.approve(KIM, "ledger", "a".repeat(64));
  assert.equal((await start()).code, "loginApproval");
  assert.equal(s.sent("mac_kim").length, 0);
  await approve(s, "ledger");
  assert.equal((await start()).ok, true);
});

test("ATTACK: a computer merely lent, a server kept for its owner's own, and one the card doesn't name take no turn", async () => {
  const cases = [
    ["lent to every bot, not kept for them", { kim: { bots: "workspace" } }],
    ["kept for its owner's own bots", { kim: { bots: "mine", dedicated: true } }],
    ["no box for each run", { kim: { bots: "workspace" }, facts: NODE_FACTS }],
  ];
  for (const [name, options] of cases) {
    const s = await office(options);
    assert.equal((await s.ask("assign", turnOf({ machineId: "mac_kim" }), turnBot())).code, "unknown_machine", name);
    assert.equal((await s.ask("assign", s.helper({ machineId: "mac_kim" }))).code, "unknown_machine", name);
    assert.deepEqual((await room(s)).machines, [], name);
    assert.equal(s.sent("mac_kim").length, 0, name);
  }
  // "Any" is any of its person's own, and what the body names is not read for a turn.
  const any = await office({ lines: { computer: "any", only_my_computers: "on" } });
  await any.ask("assign", turnOf({ machineId: "mac_kim" }), turnBot());
  assert.deepEqual([(await room(any, { machineId: "any" })).machines.map(({ id }) => id), any.sent("mac_kim").length], [["mac_nora"], 0]);
});

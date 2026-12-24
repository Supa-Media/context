/**
 * A texted turn knows their computers (`machines/forTurn.js`, Dev,
 * 2026-11-04): the splitting bench (gh-149) gave every person a paired
 * computer, and no code answer of twelve ran there.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named check observed failing, reverted.
 *
 *  1. `computersLine` naming a computer with neither Claude Code nor Codex.
 *     → "a computer with no coding tool, or none at all, adds nothing to the turn" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { codeComputers, computersLine, delegatedToComputer } from "../src/machines/forTurn.js";

const STUDIO = { workspaceId: "ws1", id: "mch_1", name: "Studio Mac", online: true, tools: ["claude", "codex"], folders: ["~/code"], ownerId: "u1", slots: 3 };

test("a computer with no coding tool, or none at all, adds nothing to the turn", () => {
  assert.equal(computersLine([]), "");
  assert.equal(computersLine(null), "");
  assert.equal(computersLine([{ ...STUDIO, tools: [] }]), "");
  assert.deepEqual(codeComputers([{ ...STUDIO, tools: ["claude"] }, { ...STUDIO, name: "Pi", tools: [] }]).map((each) => each.name), ["Studio Mac"]);
});

test("a texted turn with a paired computer is told it by name, what goes there, and never to ask which", () => {
  const line = computersLine([STUDIO]);
  assert.match(line, /They have a computer paired with Tex: "Studio Mac" \(online; Claude Code, Codex; 3 slots\)/);
  assert.match(line, /on_computer \{ name: "Studio Mac" \}/);
  assert.match(line, /Never Tex's cloud, never delegate/);
  assert.match(line, /never ask which repo or which computer/);
  assert.doesNotMatch(line, /plan_big_ask/, "the planner is named only when the turn has it");
  assert.match(computersLine([STUDIO], { planning: true }), /split there with send action plan/);
  assert.match(computersLine([{ ...STUDIO, online: false, name: 'Old "box"' }]), /"Old 'box'" \(offline;/);
  assert.doesNotMatch(computersLine([{ ...STUDIO, online: false }]), /always go to it/);
  assert.match(computersLine([{ ...STUDIO, online: false }]), /run it in Tex's cloud/);
  assert.deepEqual(codeComputers([{ ...STUDIO, online: false }]), []);
  assert.deepEqual(codeComputers([{ ...STUDIO, online: false }, { ...STUDIO, name: "Pi" }]).map((each) => each.name), ["Pi"]);
  assert.equal(delegatedToComputer([{ ...STUDIO, online: false }]), null);
});

test("a texted turn is told about Tex's own computer only while the config wires it", () => {
  assert.equal(computersLine([], { own: false }), "", "unwired: no word of it");
  const alone = computersLine([], { own: true });
  assert.match(alone, /Tex has a Linux computer of its own/);
  assert.match(alone, /send action background with no on_computer/);
  assert.match(alone, /never say there is no computer/);
  const beside = computersLine([STUDIO], { own: true });
  assert.match(beside, /on_computer \{ name: "Studio Mac" \}/, "their repos still go to their computer");
  assert.match(beside, /builds or scripts in their repos/);
  assert.doesNotMatch(beside, /crunching many files/, "loose number-crunching no longer goes to their laptop");
  assert.match(beside, /Tex has a Linux computer of its own/);
  assert.equal(computersLine([STUDIO]), computersLine([STUDIO], { own: false }), "unwired: their line is unchanged");
  assert.match(computersLine([STUDIO]), /running scripts, builds or crunching many files/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { positionsFromNotes } from "../src/projects/positionsFromNotes.js";

const path = "organization/positions/lead/about.md";
const seat = (actor, kind = "bot", cards = []) => positionsFromNotes([{ path, properties: { pos: "pos-7", kind, actor } }], [], true, undefined, cards, true);
const card = (path, properties = {}) => ({ path, properties: { bot: "Forge", ...properties } });

test("bot actor links resolve to their card's mail name, while old actors and people remain unchanged", () => {
  const cards = [card("bots/seyi/forge/about.md", { mail_name: "forge-mail" })];
  for (const link of ["[[bots/seyi/forge/about]]", "[Forge](../../../bots/seyi/forge/about.md)"]) {
    assert.equal(seat(link, "bot", cards).positions[0].actor, "forge-mail");
  }
  assert.equal(seat("forge", "bot", cards).positions[0].actor, "forge");
  assert.equal(seat("user-123", "human", cards).positions[0].actor, "user-123");
});

test("invalid or ambiguous linked cards leave the position vacant and identify it", () => {
  const path = "bots/seyi/forge/about.md";
  const link = "[[bots/seyi/forge/about]]";
  for (const cards of [[], [{ path, properties: { kind: "human" } }], [card(path), card("bots/other/forge/about.md")]]) {
    const result = seat(link, "bot", cards);
    assert.equal(result.positions[0].actor, null);
    assert.match(result.issues.join(" "), /pos-7/);
  }
  assert.equal(seat(`${link} extra`, "bot", [card(path)]).positions[0].actor, null);
});

test("linked actors are vacant by default until the flag is enabled", () => {
  const result = positionsFromNotes([{ path, properties: { pos: "pos-7", kind: "bot", actor: "[[bots/seyi/forge/about]]" } }], [], true, undefined, [card("bots/seyi/forge/about.md")]);
  assert.equal(result.positions[0].actor, null);
});

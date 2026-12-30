import assert from "node:assert/strict";
import { test } from "node:test";
import { positionGraph } from "../src/organization/positionGraph.js";

const p = (id, parent = null, actor = null, kind = "human", areas = []) => ({ id, parent, actor, kind, areas });
const l = (from, to, areas = ["x"], actions = ["edit"], exclusions = [], expiresAt = null) => ({
  from,
  to,
  areas,
  actions,
  exclusions,
  expiresAt,
});

test("owner and human resolution follow nearest assigned seat", () => {
  const g = positionGraph([p("root", null, "a", "human", ["x"]), p("child", "root", "b")], []);
  assert.equal(g.ownerOf("x").id, "root");
  assert.equal(g.humanFor("x").id, "root");
  assert.equal(g.ownerOf("missing"), null);
});
test("delegation is direct, scoped, active, and owner-bound", () => {
  const ps = [p("a", null, "a"), p("b", null, "b", "human", ["x"]), p("c", null, "c"), p("bot", null, "bot", "bot")];
  const g = positionGraph(ps, [l("a", "b"), l("b", "c")]);
  assert.equal(g.actsFor("a", "b", "x", "edit", 0), true);
  assert.equal(g.actsFor("a", "c", "x", "edit", 0), false);
  assert.equal(g.actsFor("b", "b", "x", "edit", 0), false);
  assert.equal(positionGraph(ps, [l("a", "b", ["x"], ["edit"], [], 5)]).actsFor("a", "b", "x", "edit", 5), false);
  assert.equal(positionGraph(ps, [l("a", "bot")]).actsFor("a", "bot", "x", "edit", 0), false);
});
test("rejects malformed identities and graph cycles", () => {
  assert.throws(() => positionGraph([p("a"), p("a")], []));
  assert.throws(() => positionGraph([p("a", "missing")], []));
  assert.throws(() => positionGraph([p("a", "b"), p("b", "a")], []));
  assert.throws(() => positionGraph([p("a")], [l("a", "z")]));
  assert.throws(() => positionGraph([p("a"), p("b")], [l("a", "b"), l("b", "a")]));
});
test("an assistant may represent a human for a scoped action only", () => {
  const ps = [
    p("lead", null, "person", "human", ["x"]),
    p("assistant", "lead", "bot", "bot"),
    p("vacant", "lead", null, "human", ["y"]),
  ];
  const g = positionGraph(ps, [l("assistant", "lead", ["x", "y"], ["edit", "release"], ["release"])]);
  assert.equal(g.actsFor("assistant", "lead", "x", "edit", 1), true);
  assert.equal(g.actsFor("assistant", "lead", "y", "edit", 1), false);
  assert.equal(g.actsFor("assistant", "lead", "x", "release", 1), false);
  assert.equal(g.humanFor("y").id, "lead");
  assert.throws(() => positionGraph([p("a", null, "a", "human", ["x", "x"])], []));
});

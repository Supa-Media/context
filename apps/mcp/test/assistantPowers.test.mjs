import assert from "node:assert/strict";
import { test } from "node:test";
import { actingLabel, assistantLinkProblems, assistantsWithPower, assistantWithPower } from "../src/organization/assistantPowers.js";
import { orgCoreOn } from "../src/organization/orgCore.js";

// Invented people and bots only.
const p = (id, actor, kind = "human", parent = null) => ({ id, parent, actor, kind, areas: [] });
const positions = [
  p("lead", "ada"),
  p("growth", "ada"),
  p("other-lead", "bea"),
  p("assistant", "pip", "bot", "lead"),
  p("second", "rex", "bot", "lead"),
  p("third", "zed", "bot", "lead"),
];
const link = (from, to, powers, grantedBy, more = {}) => ({
  from, to, areas: [], actions: [], exclusions: [], expiresAt: null, powers, grantedBy, ...more,
});

test("the person grants powers and the one assistant holding each is found", () => {
  const links = [link("assistant", "lead", ["mail", "obligations"], "lead")];
  assert.deepEqual(assistantLinkProblems(positions, links), []);
  assert.equal(assistantWithPower(positions, links, "lead", "mail", 0).id, "assistant");
  // Unscoped: every position the person holds.
  assert.equal(assistantWithPower(positions, links, "growth", "obligations", 0).id, "assistant");
  assert.equal(assistantWithPower(positions, links, "lead", "personal", 0), null);
  assert.equal(assistantWithPower(positions, links, "other-lead", "mail", 0), null);
  assert.equal(assistantWithPower(positions, links, "assistant", "mail", 0), null);
});

test("a power limited to some of the person's positions reaches only those", () => {
  const links = [link("assistant", "growth", ["mail"], "lead", { positions: ["growth"] })];
  assert.deepEqual(assistantLinkProblems(positions, links), []);
  assert.equal(assistantWithPower(positions, links, "growth", "mail", 0).id, "assistant");
  assert.equal(assistantWithPower(positions, links, "lead", "mail", 0), null);
  // A scope may not reach someone else's position.
  assert.equal(assistantLinkProblems(positions, [link("assistant", "growth", ["mail"], "lead", { positions: ["growth", "other-lead"] })]).length, 1);
});

test("grant-down: a holder passes on no more than it has, and never to its own position", () => {
  const root = link("assistant", "lead", ["mail", "routine"], "lead");
  assert.deepEqual(assistantLinkProblems(positions, [root, link("second", "lead", ["routine"], "assistant")]), []);
  // Wider than the grantor holds.
  assert.equal(assistantLinkProblems(positions, [root, link("second", "lead", ["personal"], "assistant")]).length, 1);
  // Granting to its own position, directly or through another seat of the same bot.
  assert.equal(assistantLinkProblems(positions, [link("assistant", "lead", ["mail"], "assistant")]).length, 1);
  const twin = [...positions, p("twin", "pip", "bot")];
  assert.equal(assistantLinkProblems(twin, [link("twin", "lead", ["routine"], "lead"), link("assistant", "lead", ["routine"], "twin")]).length, 1);
  // A bot with no grant of its own grants nothing; two bots cannot vouch for each other.
  assert.equal(assistantLinkProblems(positions, [link("second", "lead", ["routine"], "assistant")]).length, 1);
  const loop = [link("second", "lead", ["routine"], "third"), link("third", "lead", ["routine"], "second")];
  assert.equal(assistantLinkProblems(positions, loop).length, 2);
  // Someone else's person grants nothing for ada.
  assert.equal(assistantLinkProblems(positions, [link("assistant", "lead", ["mail"], "other-lead")]).length, 1);
});

test("a manager above the person grants and revokes their powers; nobody else does", () => {
  // boss -> lead -> report; ada holds lead and growth (growth under boss too), cy holds report.
  const org = [
    p("boss", "kim"),
    p("lead", "ada", "human", "boss"),
    p("growth", "ada", "human", "boss"),
    p("report", "cy", "human", "lead"),
    p("side", "bea", "human", "boss"),
    p("assistant", "pip", "bot", "boss"),
    p("second", "rex", "bot", "lead"),
    p("boss-bot", "kim-bot", "bot", "boss"),
  ];
  const grant = link("assistant", "lead", ["mail", "obligations", "routine"], "boss");
  assert.deepEqual(assistantLinkProblems(org, [grant]), []);
  assert.equal(assistantWithPower(org, [grant], "lead", "mail", 0).id, "assistant");
  assert.equal(assistantWithPower(org, [grant], "growth", "obligations", 0).id, "assistant");
  // Revoking is the manager's too: a revoked link grants nothing.
  assert.equal(assistantWithPower(org, [{ ...grant, revokedAt: 5 }], "lead", "mail", 6), null);
  // Any ancestor, not only the direct parent.
  assert.deepEqual(assistantLinkProblems(org, [link("second", "report", ["mail"], "boss")]), []);
  // The assistant may pass it down as before.
  assert.deepEqual(assistantLinkProblems(org, [grant, link("second", "growth", ["routine"], "assistant", { positions: ["growth"] })]), []);
  // A peer, a report, or a bot above grants nothing.
  assert.equal(assistantLinkProblems(org, [link("assistant", "lead", ["mail"], "side")]).length, 1);
  assert.equal(assistantLinkProblems(org, [link("assistant", "lead", ["mail"], "report")]).length, 1);
  assert.equal(assistantLinkProblems(org, [link("second", "report", ["mail"], "assistant")]).length, 1);
  // A manager above only one of the positions covered grants nothing for the other.
  assert.equal(assistantLinkProblems(org, [link("second", "report", ["mail"], "lead", { positions: ["report"] })]).length, 0);
  const two = [...org, p("report-2", "cy", "human", "side")];
  assert.equal(assistantLinkProblems(two, [link("second", "report", ["mail"], "lead")]).length, 1);
  // The receiver is never a person's position, the manager's own included.
  assert.equal(assistantLinkProblems(org, [link("boss", "lead", ["mail"], "boss")]).length, 1);
  // A parent loop makes nobody an ancestor (fail closed).
  const loop = [p("x", "kim", "human", "y"), p("y", "ada", "human", "x"), p("bot", "pip", "bot")];
  assert.equal(assistantLinkProblems(loop, [link("bot", "y", ["mail"], "x")]).length, 1);
});

test("passing mail on moves its home down, and it lapses with the grant above it", () => {
  const links = [
    link("assistant", "lead", ["mail"], "lead", { expiresAt: 10 }),
    link("second", "growth", ["mail"], "assistant", { positions: ["growth"] }),
  ];
  assert.deepEqual(assistantLinkProblems(positions, links), []);
  assert.equal(assistantWithPower(positions, links, "growth", "mail", 5).id, "second");
  assert.equal(assistantWithPower(positions, links, "lead", "mail", 5).id, "assistant");
  assert.equal(assistantWithPower(positions, links, "growth", "mail", 10), null);
});

test("routine is a vote, so several assistants may hold it", () => {
  const links = [link("assistant", "lead", ["routine"], "lead"), link("second", "lead", ["routine"], "lead")];
  assert.deepEqual(assistantLinkProblems(positions, links), []);
  assert.deepEqual(assistantsWithPower(positions, links, "lead", "routine", 0).map((x) => x.id), ["assistant", "second"]);
  assert.equal(assistantWithPower(positions, links, "lead", "routine", 0), null);
});

test("each power has one home; two assistants for one power fail closed", () => {
  const links = [link("assistant", "lead", ["mail"], "lead"), link("second", "lead", ["mail"], "lead")];
  assert.equal(assistantLinkProblems(positions, links).length >= 1, true);
  assert.equal(assistantWithPower(positions, links, "lead", "mail", 0), null);
});

test("expiry, revocation and malformed powers", () => {
  assert.equal(assistantWithPower(positions, [link("assistant", "lead", ["mail"], "lead", { expiresAt: 5 })], "lead", "mail", 5), null);
  assert.equal(assistantWithPower(positions, [link("assistant", "lead", ["mail"], "lead", { revokedAt: 5 })], "lead", "mail", 6), null);
  for (const powers of [[], ["mail", "mail"], ["sign-anything"], "mail"])
    assert.equal(assistantLinkProblems(positions, [link("assistant", "lead", powers, "lead")]).length, 1);
  assert.equal(assistantLinkProblems(positions, [link("lead", "assistant", ["mail"], "lead")]).length, 1);
  assert.equal(assistantLinkProblems(positions, [link("assistant", "lead", ["mail"], undefined)]).length, 1);
  // Links without powers are not assistant links.
  assert.deepEqual(assistantLinkProblems(positions, [{ from: "assistant", to: "lead", areas: ["x"], actions: ["a"], exclusions: [], expiresAt: null }]), []);
});

test("acting label and the flag", () => {
  assert.equal(actingLabel("Pip", "@ada", "mail"), "Pip for @ada, under mail");
  assert.equal(orgCoreOn({}, "supa"), false);
  assert.equal(orgCoreOn({ CONTEXT_ORG_CORE: "on" }, "supa"), true);
  assert.equal(orgCoreOn({ CONTEXT_ORG_CORE: "@supa, @alice" }, "alice"), true);
  assert.equal(orgCoreOn({ CONTEXT_ORG_CORE: "@supa" }, "@supa"), true);
  assert.equal(orgCoreOn({ CONTEXT_ORG_CORE: "@supa" }, "other"), false);
  assert.equal(orgCoreOn({ CONTEXT_ORG_CORE: "off" }, "off"), false);
});

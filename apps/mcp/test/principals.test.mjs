// Whose a bot is, and who answers for that person (`src/workspaceStore/principals.js`; agent mail v2, changes 5 and
// 10): escalations and dead letters never cross from one person's bots to another's. Fake values only.
//
// Sabotage: drop the `cardOwner(card) !== principal` test in `ownedBot` → "never another person's bot" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { deadLetterOwnerOf, delegateOfPrincipal, principalOf } from "../src/workspaceStore/principals.js";

const CARDS = {
  "ops-bot": { slug: "ops-bot", path: "bots/nora/ops-bot/about.md", ownerFolder: "nora", props: { holder: "Ops Bot" } },
  "keeper": { slug: "keeper", path: "bots/nora/keeper/about.md", ownerFolder: "nora", props: { holder: "Keeper" } },
  "helper-bot": { slug: "helper-bot", path: "bots/kim/helper-bot/about.md", ownerFolder: "kim", props: { holder: "Helper Bot" } },
  "loner": { slug: "loner", path: "bots/loner/about.md", ownerFolder: null, props: { holder: "Loner" } },
};
const byName = (name) => CARDS[String(name).toLowerCase().replace(/\s+/g, "-")] ?? null;
const bots = { cardOf: byName, cardOfMail: byName };
const PEOPLE = {
  "areas/people/nora.md": { kind: "person", holder: "@nora", delegate: "Ops Bot", dead_letter: "Keeper" },
  "areas/people/kim.md": { kind: "person", holder: "@kim", delegate: "Helper Bot" },
  // Anyone may edit a person card: this one points at Nora's bots.
  "areas/people/eve.md": { kind: "person", holder: "@eve", delegate: "Ops Bot", dead_letter: "Keeper" },
};
const facts = { props: ({ paths }) => ({ props: paths.filter((path) => PEOPLE[path]).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: PEOPLE[path] }) })) }) };
const where = { bots, facts, areasRoot: () => "areas" };

test("a bot's principal is its card's owner; a person is their own", () => {
  assert.equal(principalOf(bots, "ops-bot"), "@nora");
  assert.equal(principalOf(bots, "Helper Bot"), "@kim");
  assert.equal(principalOf(bots, "@Nora"), "@nora");
  assert.equal(principalOf(bots, "kim", { facts, areasRoot: "areas" }), "@kim");
  assert.equal(principalOf(bots, "loner"), null);
  assert.equal(principalOf(bots, "nobody"), null);
  assert.equal(principalOf(bots, ""), null);
});

test("the delegate and dead-letter owner come from the person card", () => {
  assert.equal(delegateOfPrincipal(where, "@nora"), "ops-bot");
  assert.equal(deadLetterOwnerOf(where, "@nora"), "keeper");
  // No dead_letter: the delegate owns the list.
  assert.equal(deadLetterOwnerOf(where, "@kim"), "helper-bot");
  assert.equal(delegateOfPrincipal(where, "@nobody"), null);
});

test("never another person's bot, whatever a person card says", () => {
  assert.equal(delegateOfPrincipal(where, "@eve"), null);
  assert.equal(deadLetterOwnerOf(where, "@eve"), null);
});

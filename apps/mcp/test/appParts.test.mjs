// A tool Context keeps asks an app for its part by name (`src/apps/parts.js`), and carries on with no app here
// (`src/orient/withoutAreas.js`; SUPA-553).
import assert from "node:assert/strict";
import { test } from "node:test";

import { appPart, partsOf } from "../src/apps/parts.js";
import * as none from "../src/apps/noApps.js";
import { WITHOUT_AREAS } from "../src/orient/withoutAreas.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { RULES, said, world } from "./setAreaWorld.mjs";

test("a part is the one app's that has it, and null for none", () => {
  const part = partsOf(() => ({ a: { greet: () => "a", other: 1 }, b: { leave: () => "b" } }));
  assert.equal(part("greet")(), "a");
  assert.equal(part("leave")(), "b");
  assert.equal(part("other"), null, "only a function is a part");
  assert.equal(part("nothing"), null);
  assert.equal(partsOf(() => none.partBindings)("greet"), null);
});

test("two apps with one part are refused, never one of them picked", () => {
  assert.throws(() => partsOf(() => ({ a: { greet: () => 1 }, b: { greet: () => 2 } }))("greet"), /Two apps with a part named greet: a, b/);
});

test("every part orient asks for is there, with a plain answer for a build without it", () => {
  for (const name of Object.keys(WITHOUT_AREAS)) assert.equal(typeof appPart(name), "function", name);
  for (const name of ["setAreaSettings", "setAreaWork", "withRoutineBrief"]) assert.equal(typeof appPart(name), "function", name);
});

const ORG = { folders: [], guide: async () => "## Your place\nLead of finance.", texSeatLine: async () => "Tex answers texts." };
const BOTS = {
  "bots/ledger/about.md": "---\nholder: Ledger\nbot: grok\nbelongs_to: \"@nora\"\n---\n",
  "bots/scout/about.md": "---\nholder: Scout\nbot: grok\nbelongs_to: \"@nora\"\n---\n",
};

test("with no Areas, a bot is still told its place and the other bots, and nobody holds an area", async () => {
  const { store } = await world({ ...BOTS, "areas/finance/about.md": "---\nowner: Ledger\n---\n# Finance\n" });
  const at = [store, "private", [...RULES, { prefix: "bots", vis: "team" }], new PrivacyOverrides()];
  const answer = said(await WITHOUT_AREAS.holderAnswer(...at, "Ledger", { since: null, org: ORG }));
  assert.match(answer, /nobody holds an area/);
  assert.match(answer, /## Your place\nLead of finance\./);
  assert.match(answer, /- Scout \(@nora's\) — holds no area yet/);
  assert.doesNotMatch(answer, /areas\/finance/);
  const roster = said(await WITHOUT_AREAS.rosterAnswer(...at, ORG));
  assert.match(roster, /Tex answers texts\./);
  assert.match(roster, /- Ledger \(@nora's\)/);
  assert.equal(await WITHOUT_AREAS.areaSeatsSection(), "");
  assert.equal((await WITHOUT_AREAS.areaAnswer()).isError, true);
});

test("with no Areas, a bot whose card is inside an Areas folder by another name is still on the roster", async () => {
  const { store } = await world({ "areas/about.md": "# Not it\n", "organization/areas/bots/ledger/about.md": BOTS["bots/ledger/about.md"] });
  const facts = store.treeFacts?.bind(store);
  store.treeFacts = async (ask) => (ask?.ask === "jobs" ? { served: true, roots: ["areas", "organization"], jobs: { areas: "organization/areas" } } : (await facts?.(ask)) ?? null);
  const at = [store, "private", [...RULES, { prefix: "organization", vis: "team" }], new PrivacyOverrides()];
  assert.match(said(await WITHOUT_AREAS.rosterAnswer(...at, ORG)), /- Ledger \(@nora's\)/);
});

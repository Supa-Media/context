// What an app in a workspace object is told of a note's front matter and of who a name reaches (`src/apps/objectPeople.js`).
// Each rule itself is held where it lives (`principals.test.mjs`, `personNamed`); here, that the app gets that rule, and
// once() reads the folder and the cards once.
//
// Sabotage, confirmed:
//  1. `once` handing on `areasRoot` and `bots` as given → "a pass over a list" fails.
//  2. `assistantOf` as `botOf` → "Tex" fails.
//  3. `botOf` answering whatever bot the card names → "another person's bot" fails.
//  4. `said` ignored in `seatedAt` → "front matter already read" fails.

import { test } from "node:test";
import assert from "node:assert/strict";
import { objectPeople } from "../src/apps/objectPeople.js";

const NOTES = {
  "areas/people/ada.md": { kind: "person", name: "Ada Byron", delegate: "Aide", dead_letter: "Keeper" },
  "areas/people/cal.md": { kind: "person", delegate: "Tex" },
  "areas/people/eve.md": { kind: "person", delegate: "Aide" },
  "seats/pos-1/about.md": { kind: "bot", actor: "Aide" },
  "seats/pos-2/about.md": { kind: "human", holder: "Aide" },
};
const CARDS = Object.fromEntries(["aide", "keeper"].map((slug) => [slug, { slug, path: `bots/ada/${slug}/about.md`, ownerFolder: "ada", props: { bot: slug, mail_name: slug } }]));

function world() {
  const read = { bots: 0, root: 0, props: 0 };
  const cardOf = (name) => CARDS[String(name).toLowerCase()] ?? null;
  const facts = { props: ({ paths: [path] }) => (read.props++, { props: NOTES[path] ? [{ path, sealed: path.includes("sealed"), props: JSON.stringify({ properties: NOTES[path] }) }] : [] }) };
  const rows = { filesUnder: (prefix) => Object.keys(NOTES).filter((path) => path.startsWith(prefix)).map((path) => ({ path })) };
  return { read, ...objectPeople({ facts, rows, bots: () => (read.bots++, { cardOf, cardOfMail: cardOf }), areasRoot: () => (read.root++, "areas") }) };
}

test("a note's front matter, or null for no such note", () => {
  const { props } = world();
  assert.equal(props("areas/people/ada.md").name, "Ada Byron");
  assert.equal(props("areas/people/nobody.md"), null);
});

test("who a name is, who a bot belongs to, and which bot answers for a person", () => {
  const { people } = world();
  assert.deepEqual(["Ada Byron", "@ada", "Nobody"].map(people.named), ["@ada", "@ada", null]);
  assert.deepEqual(["Aide", "ada", "Stray"].map(people.behind), ["@ada", "@ada", null]);
  assert.deepEqual([people.botOf("@ada"), people.standInOf("@ada")], ["aide", "keeper"]);
});

test("Tex is said only where it is asked for, and another person's bot answers for nobody", () => {
  const { people } = world();
  assert.deepEqual([people.assistantOf("@cal"), people.botOf("@cal"), people.assistantOf("ada")], ["tex", null, "aide"]);
  assert.deepEqual([people.botOf("@eve"), people.assistantOf("@eve"), people.standInOf("@eve")], [null, null, null], "another person's bot");
});

test("the bot in a seat, from front matter already read where there is some", () => {
  const { people, read } = world();
  assert.deepEqual([people.seatedAt("seats/pos-1/about.md"), people.seatedAt("seats/pos-2/about.md"), people.seatedAt("seats/none/about.md")], ["Aide", null, null]);
  read.props = 0;
  assert.equal(people.seatedAt("seats/pos-1/about.md", { kind: "bot", actor: "Keeper" }), "Keeper");
  assert.equal(read.props, 0, "front matter already read");
});

test("a pass over a list finds the areas folder and the bots once", () => {
  const { people, read } = world();
  const known = people.once();
  for (let i = 0; i < 5; i += 1) assert.deepEqual([known.botOf("@ada"), known.standInOf("@ada"), known.behind("Aide")], ["aide", "keeper", "@ada"]);
  assert.deepEqual([read.root, read.bots], [1, 1]);
});

test("where there are no notes, bots or areas folder to read, every answer is null", () => {
  const { props, people } = objectPeople({ facts: null });
  assert.equal(props("a.md"), null);
  for (const from of [people, people.once()]) assert.deepEqual([from.named("Ada"), from.behind("Ada"), from.botOf("@ada"), from.assistantOf("@ada"), from.standInOf("@ada"), from.seatedAt("a.md")], [null, null, null, null, null, null]);
});

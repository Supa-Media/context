/**
 * What a bot is drawn as, picked through `manage area` (`src/tools/notes/botCharacter.js`).
 *
 * ## Sabotage record
 *
 * Not clearing `avatar` on a pick failed "a bot picks a character". Ignoring the other cards failed "a random character".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import botCharacters from "../../../packages/shared/src/botCharacters.cjs";
import { FINANCE, run, said, world } from "./setAreaWorld.mjs";

const { BOT_CHARACTER_NAMES, parseCharacterLine } = botCharacters;

// A 1×1 PNG.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

// Seyi, 2026-12-22: "make it easy for agents to choose a random character for a bots image, or choose a specific icon and
// color, and even put a custom image in there".
test("a bot picks a character and a color by name or mark, with no area, and a picture goes when it does", async () => {
  const { store, props } = await world({ "areas/finance/about.md": FINANCE });
  await run(store, { bot: { name: "Finance", avatar: { data: PNG } } });
  const picked = await run(store, { bot: { name: "Finance", character: "*", color: "sky" } });
  assert.equal(picked.isError, undefined, said(picked));
  assert.match(said(picked), /drawn as star sky/);
  const card = await props("bots/finance/about.md");
  assert.equal(card.character, "star sky");
  assert.equal(card.avatar, undefined);
  // A color alone keeps the character, and leaves a picture be.
  await run(store, { bot: { name: "Finance", avatar: { data: PNG } } });
  await run(store, { bot: { name: "Finance", color: "plum" } });
  const after = await props("bots/finance/about.md");
  assert.equal(after.character, "star plum");
  assert.match(String(after.avatar), /^upload-/);
  await run(store, { bot: { name: "Finance", character: null } });
  assert.equal((await props("bots/finance/about.md")).character, undefined);
});

test("a random character is one no other bot picked, and a wrong one says what there is", async () => {
  const free = "tilde";
  const others = Object.fromEntries(BOT_CHARACTER_NAMES.filter((each) => each.name !== free).map((each) => [`bots/b-${each.name}/about.md`, `---\nholder: B ${each.name}\nkind: agent\nbot: grok\ncharacter: ${each.name}\n---\n`]));
  const { store, props } = await world({ "areas/finance/about.md": FINANCE, ...others });
  const result = await run(store, { bot: { name: "Finance", character: "random" } });
  assert.equal(result.isError, undefined, said(result));
  const pick = parseCharacterLine((await props("bots/finance/about.md")).character);
  assert.equal(BOT_CHARACTER_NAMES[pick.character].name, free);
  assert.notEqual(pick.color, undefined);
  // Tex's # is nobody else's.
  for (const wrong of [{ character: "#" }, { color: "blue" }, { character: "star", avatar: { data: PNG } }]) {
    assert.equal((await run(store, { bot: { name: "Finance", ...wrong } })).isError, true, JSON.stringify(wrong));
  }
});

// Which card settles a check-in when several share a name or a folder: the second half of `checkInCard.test.mjs`, whose header
// holds the sabotage record. A file of its own because each case builds many workspaces, and together the two took more than
// half of the 120 seconds a file may take, and all of it on a busy machine.
import test from "node:test";
import assert from "node:assert/strict";
import { skip, card, RUNNER, SEALED, BROKEN, LEFT_OUT, HOME, ELSEWHERE, UNREAD, UNSEEN, UNFIT, EXCLUSIVE, STALE, WAYS, world, refuses, admits, TWICE, BOBS, OLDER } from "./helpers/checkInCardWorld.mjs";

const NEW_NAME = { mail_name: "forge-ada" };
const bob = (lines = {}) => card("Forge", { owner: "@bob", mail_name: "forge", ...lines });
const TOO_LONG = { note: "x".repeat(33_000) };

test("a card below an owner's own card is judged like any other", { skip }, async () => {
  const owners = { "bots/ada/about.md": card("Ada's desk", { mail_name: "desk" }) };
  for (const asked of ["Forge", "bots/ada/forge", "bots/forge"]) {
    for (const [label, text, says] of TWICE) {
      await refuses(`${label}, ${asked}`, { cards: { ...owners, [HOME]: text } }, says, { asked });
      await refuses(`${label}, hidden, ${asked}`, { cards: { ...owners, [HOME]: text }, hidden: [HOME] }, UNSEEN, { asked });
    }
    await refuses(`left out, ${asked}`, { cards: { ...owners, [HOME]: LEFT_OUT } }, UNREAD, { asked });
    await admits(`its rightful bot, ${asked}`, { cards: { ...owners, [HOME]: card("Forge") } }, "forge", { asked });
  }
});

test("a folder that names no owner follows the same order as a name", { skip }, async () => {
  for (const path of [HOME, OLDER]) {
    for (const asked of ["Forge", "bots/forge"]) {
      const beside = (text) => ({ cards: { [BOBS]: bob(), [path]: text } });
      const at = `${path}, ${asked}`;
      await refuses(`hidden, ${at}`, { ...beside(card("Forge", NEW_NAME)), hidden: [path] }, UNSEEN, { asked });
      await refuses(`encrypted, ${at}`, beside(SEALED), UNFIT, { asked });
      await refuses(`left out, ${at}`, beside(LEFT_OUT), UNREAD, { asked });
      await refuses(`readable, ${at}`, beside(card("Forge", NEW_NAME)), STALE, { asked });
      await refuses(`its runner's, ${at}`, beside(card("Forge", RUNNER)), EXCLUSIVE, { asked });
    }
  }
  await admits("no card of their own", { cards: { [BOBS]: bob() } }, "forge", { asked: "bots/forge" });
  // The one call that fixes it names the bot, not its folder.
  for (const asked of ["bots/forge", "bots/ada/forge", "bots/ada/forge/about.md"]) {
    const w = await world({ cards: { [HOME]: card("Forge", NEW_NAME) } });
    assert.match((await w.checkIn("trips", { asked })).text, /setup_bot: "forge" }/, asked);
  }
});

test("the three words a bot can ask by, beside another owner's card that signs the name", { skip }, async () => {
  const ASKED = ["Forge", "bots/forge", "bots/bob/forge"];
  const beside = (text, { bobs = {}, path = HOME, more = {}, hide = false } = {}) => ({ cards: { [BOBS]: bob(bobs), ...(text === undefined ? {} : { [path]: text }), ...more }, hidden: hide ? [path] : [] });
  const seenAs = [["readable", {}, false], ["hidden", {}, true], ["too long", TOO_LONG, false]];
  const says = (label, readable) => (label === "hidden" ? UNSEEN : label === "too long" ? UNFIT : readable);
  for (const asked of ASKED) {
    for (const [label, lines, hide] of seenAs) {
      const fresh = card("Forge", { ...NEW_NAME, ...lines });
      const at = `${label}, ${asked}`;
      // The one case where the word asked makes a difference: another person's bot is asked for by its folder.
      if (asked === "bots/bob/forge") {
        await admits(`a new name, ${at}`, beside(fresh, { hide }), "forge", { asked });
        await refuses(`a new name, bob's is its runner's, ${at}`, beside(fresh, { hide, bobs: RUNNER }), EXCLUSIVE, { asked });
      } else {
        for (const bobs of [{}, RUNNER]) await refuses(`a new name, ${at}`, beside(fresh, { hide, bobs }), says(label, STALE), { asked });
      }
      await refuses(`its runner's, ${at}`, beside(card("Forge", { ...RUNNER, ...lines }), { hide }), says(label, EXCLUSIVE), { asked });
    }
    await admits(`its own card decides over bob's, ${asked}`, beside(card("Forge"), { bobs: RUNNER }), "forge", { asked });
    for (const path of [HOME, ELSEWHERE, OLDER, "bots/smithy/about.md"]) await refuses(`left out at ${path}, ${asked}`, beside(LEFT_OUT, { path }), UNREAD, { asked });
    await refuses(`encrypted, ${asked}`, beside(SEALED), UNFIT, { asked });
    await refuses(`a list for a name, ${asked}`, beside(card("Forge", { mail_name: "[forge, anvil]" }), { path: ELSEWHERE }), UNFIT, { asked });
    await refuses(`a new name, a second left out, ${asked}`, beside(card("Forge", NEW_NAME), { more: { [ELSEWHERE]: LEFT_OUT } }), UNREAD, { asked });
    const desk = { "bots/ada/about.md": card("Ada's desk", { mail_name: "desk" }) };
    await refuses(`its runner's, below an owner's card, ${asked}`, beside(card("Forge", RUNNER), { more: desk }), EXCLUSIVE, { asked });
    await refuses(`left out, below an owner's card, ${asked}`, beside(LEFT_OUT, { more: desk }), UNREAD, { asked });
    // Encrypted at the saved name's path, which is not the word asked.
    await refuses(`encrypted at the saved name, ${asked}`, { ...beside(SEALED, { path: "bots/ada/smith/about.md" }), bound: [["forge", "Smith"]] }, UNFIT, { asked: asked === "Forge" ? "forge" : asked });
  }
  await admits("no card of their own", beside(undefined), "forge", { asked: "bots/bob/forge" });
});

test("a folder that names its owner stands for no one else's card", { skip }, async () => {
  const asked = "bots/bob/forge";
  await refuses("bob's is its runner's", { cards: { [BOBS]: bob(RUNNER) } }, EXCLUSIVE, { asked });
  // Their own folder never stands for another owner's card.
  for (const way of WAYS) {
    const w = await world({ cards: { [BOBS]: bob() } });
    await w.checkIn(way, { asked: "bots/ada/forge" });
    assert.deepEqual(w.checks(), [], way);
    // Nor another owner's for theirs.
    const own = await world({ cards: { [HOME]: card("Forge") } });
    await own.checkIn(way, { asked: "bots/bob/forge" });
    assert.deepEqual(own.checks(), [], way);
  }
});

test("another owner's folder says nothing of a card there that is not this bot's", { skip }, async () => {
  const asked = "bots/bob/forge";
  for (const way of WAYS) {
    const told = [];
    for (const options of [{}, ...[bob({ mail_name: "forge-bob" }), SEALED, BROKEN].map((text) => ({ cards: { [BOBS]: text }, hidden: [BOBS] }))]) {
      const w = await world(options);
      told.push((await w.checkIn(way, { asked })).text);
      assert.deepEqual(w.checks(), [], way);
    }
    assert.equal(new Set(told).size, 1, way);
    assert.doesNotMatch(told[0], UNSEEN, way);
  }
  await refuses("it signs the bound name", { cards: { [BOBS]: bob() }, hidden: [BOBS] }, UNSEEN, { asked });
});

test("several of another owner's cards that sign one name", { skip }, async () => {
  const other = "bots/bob/smithy/about.md";
  for (const asked of ["Forge", "bots/forge", "bots/bob/forge"]) {
    const pair = (lines) => ({ cards: { [BOBS]: bob(), [other]: card("Smith", { owner: "@bob", mail_name: "forge", ...lines }) } });
    await refuses(`hidden, ${asked}`, { ...pair(RUNNER), hidden: [other] }, UNSEEN, { asked });
    await refuses(`too long, ${asked}`, pair({ ...RUNNER, ...TOO_LONG }), UNFIT, { asked });
    await refuses(`too long and hidden, ${asked}`, { ...pair({ ...RUNNER, ...TOO_LONG }), hidden: [other] }, UNSEEN, { asked });
    await refuses(`readable, ${asked}`, pair(RUNNER), EXCLUSIVE, { asked });
    // What an encrypted or left-out card signs can't be known, so the readable one decides.
    for (const text of [SEALED, LEFT_OUT]) await admits(`unknown, ${asked}`, { cards: { [BOBS]: bob(), [other]: text } }, "forge", { asked });
  }
});

test("two of a person's own cards: the readable one that signs the bound name decides, by name or by folder", { skip }, async () => {
  const readable = { [ELSEWHERE]: card("Forge", { mail_name: "forge" }) };
  for (const asked of ["Forge", "bots/forge", "bots/ada/forge"]) {
    await admits(`hidden, ${asked}`, { cards: { ...readable, [HOME]: card("Forge", RUNNER) }, hidden: [HOME] }, "forge", { asked });
    await admits(`encrypted, ${asked}`, { cards: { ...readable, [HOME]: SEALED } }, "forge", { asked });
    await refuses(`none signs it, ${asked}`, { cards: { [ELSEWHERE]: card("Forge", NEW_NAME), [HOME]: SEALED } }, UNFIT, { asked });
  }
});

test("a list for where it runs, and a card with its bot lines gone, are mistakes", { skip }, async () => {
  await refuses("a list", { cards: { [HOME]: card("Forge", { ...RUNNER, runs_on: "[cloudflare]" }) } }, UNFIT);
  await refuses("lines gone, a card below it", { cards: { [OLDER]: "# Forge\n", "bots/forge/anvil/about.md": card("Anvil") } }, UNFIT);
  await admits("an owner's note", { cards: { [OLDER]: "# Forge's bots\n", "bots/forge/anvil/about.md": card("Anvil", { owner: "@forge" }) } });
});

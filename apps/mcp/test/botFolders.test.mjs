/**
 * Bots grouped by owner (`packages/shared/src/botFolders.cjs`; Dev2, 2026-11-28): `bots/<owner>/<bot>/`, a mail name
 * on the card, and a name looked up for whoever says it.
 *
 * ## Sabotage record
 *
 * Dropping the speaker's own folder from `findBotCard` failed "Shyoh saying Muse finds Shyoh's Muse". Letting a shared
 * name fall to the first card failed "a name two other owners share is refused with both". Giving a new bot its bare
 * name when it is taken failed "a new bot whose name is taken gets <bot>-<owner>".
 */

import test from "node:test";
import assert from "node:assert/strict";
import botFolders from "../../../packages/shared/src/botFolders.cjs";
import areaRoutines from "../../../packages/shared/src/areaRoutines.cjs";
import areaBots from "../../../packages/shared/src/areaBots.cjs";

const {
  botCardsOf,
  botOwnerLine,
  botShownName,
  cardMailName,
  cardOwner,
  findBotCard,
  mailNameFor,
  newBotMailName,
  newCardPath,
  parseBotRef,
  sameOwnerClash,
} = botFolders;

const SEYI_MUSE = { path: "bots/seyi/muse/about.md", props: { holder: "Muse", bot: "muse", belongs_to: "@seyi" } };
const SHYOH_MUSE = { path: "bots/shyoh/muse/about.md", props: { holder: "Muse", bot: "grok", mail_name: "muse-shyoh" } };
const BETH = { path: "bots/beth/about.md", props: { holder: "Beth", bot: "grok", belongs_to: "@shyoh" } };
const TEXQ = { path: "bots/seyi/tex-quality/about.md", props: { holder: "Tex Quality · Tex reply quality", bot: "grok" } };
const NOT_CARDS = [
  { path: "bots/beth/mail/about.md", props: {} },
  { path: "bots/beth/helpers/about.md", props: {} },
  { path: "bots/about.md", props: {} },
  { path: "bots/a/b/c/about.md", props: {} },
];

const cards = () => botCardsOf([SEYI_MUSE, SHYOH_MUSE, BETH, TEXQ, ...NOT_CARDS], "bots");

test("cards are read in owner folders and in the old flat ones, and nothing inside a bot's folder is one", () => {
  const found = cards();
  assert.deepEqual(found.map((card) => card.path), [SEYI_MUSE.path, SHYOH_MUSE.path, BETH.path, TEXQ.path]);
  assert.deepEqual(found.map(cardOwner), ["@seyi", "@shyoh", "@shyoh", "@seyi"]);
  // A flat bot's subfolder with an about.md is not an owner folder's bot.
  const flatSub = botCardsOf([BETH, { path: "bots/beth/notes/about.md", props: {} }], "bots");
  assert.deepEqual(flatSub.map((card) => card.path), [BETH.path]);
});

test("a card's mail name is its mail_name, else its folder's: every existing bot keeps the one it has", () => {
  const [seyi, shyoh, beth, texq] = cards();
  assert.equal(cardMailName(seyi), "muse");
  assert.equal(cardMailName(shyoh), "muse-shyoh");
  assert.equal(cardMailName(beth), "beth");
  assert.equal(cardMailName(texq), "tex-quality");
});

test("Shyoh saying Muse finds Shyoh's Muse; Seyi saying it finds Seyi's", () => {
  assert.equal(findBotCard(cards(), "Muse", { speaker: "@shyoh" })?.card?.path, SHYOH_MUSE.path);
  assert.equal(findBotCard(cards(), "muse", { speaker: "@Seyi" })?.card?.path, SEYI_MUSE.path);
  assert.equal(findBotCard(cards(), "Muse (@shyoh)", { speaker: "@seyi" })?.card?.path, SHYOH_MUSE.path);
  assert.equal(findBotCard(cards(), "Muse", { owner: "@seyi" })?.card?.path, SEYI_MUSE.path);
  assert.equal(findBotCard(cards(), "Muse (@jhon)"), null);
});

test("a name two other owners share is refused with both; a name only one owner has falls back to it", () => {
  const found = findBotCard(cards(), "Muse", { speaker: "@jhon" });
  assert.deepEqual(found?.ambiguous?.map((card) => card.path), [SEYI_MUSE.path, SHYOH_MUSE.path]);
  assert.equal(findBotCard(cards(), "Beth", { speaker: "@seyi" })?.card?.path, BETH.path);
  assert.equal(findBotCard(cards(), "Tex Quality", { speaker: "@shyoh" })?.card?.path, TEXQ.path);
  assert.equal(findBotCard(cards(), "Tex Quality · Tex reply quality")?.card?.path, TEXQ.path);
  // A mail name names its one bot.
  assert.equal(findBotCard(cards(), "muse-shyoh")?.card?.path, SHYOH_MUSE.path);
});

test("a moved card and its old flat copy are one bot, the moved one first", () => {
  const both = botCardsOf([{ path: "bots/muse/about.md", props: { holder: "Muse", belongs_to: "@seyi" } }, SEYI_MUSE], "bots");
  assert.equal(findBotCard(both, "Muse", { speaker: "@jhon" })?.card?.path, SEYI_MUSE.path);
});

test("a new bot whose name is taken gets <bot>-<owner>; a second one for the same owner is refused", () => {
  const one = botCardsOf([SEYI_MUSE], "bots");
  assert.equal(newBotMailName(one, "Muse", "@shyoh"), "muse-shyoh");
  assert.equal(newBotMailName(one, "Scout", "@shyoh"), "scout");
  assert.equal(newBotMailName(cards(), "Muse", "@shyoh"), "muse-shyoh-2");
  assert.match(sameOwnerClash(cards(), "Muse", "@shyoh") ?? "", /Call it Muse 2 or rename it/);
  assert.equal(sameOwnerClash(one, "Muse", "@shyoh"), null);
  assert.equal(newCardPath("bots", "Muse", "@shyoh"), "bots/shyoh/muse/about.md");
  assert.equal(newCardPath("bots", "Muse", ""), "bots/muse/about.md");
});

test("a bot is shown with its owner only where two bots share the name", () => {
  const [seyi, shyoh, beth] = cards();
  assert.equal(botShownName(cards(), shyoh), "Shyoh's Muse");
  assert.equal(botShownName(cards(), seyi), "Seyi's Muse");
  assert.equal(botShownName(cards(), beth), "Beth");
  assert.equal(botOwnerLine(cards(), shyoh), "Muse (@shyoh)");
  assert.equal(botOwnerLine(cards(), beth), "Beth");
  assert.equal(botShownName(botCardsOf([SEYI_MUSE], "bots"), botCardsOf([SEYI_MUSE], "bots")[0]), "Muse");
});

test("an owner line reaches the mail name of the card it names, and plain Muse keeps working while one exists", () => {
  assert.deepEqual(parseBotRef("Muse (@shyoh)"), { name: "Muse", owner: "@shyoh" });
  assert.deepEqual(parseBotRef("Muse"), { name: "Muse", owner: null });
  assert.equal(mailNameFor(cards(), "Muse (@shyoh)"), "muse-shyoh");
  assert.equal(mailNameFor(cards(), "Muse (@seyi)"), "muse");
  assert.equal(mailNameFor(botCardsOf([SEYI_MUSE], "bots"), "Muse"), "muse");
  // No card at all: the name's own, as before owner folders.
  assert.equal(mailNameFor([], "Finance Bot"), "finance-bot");
  assert.equal(mailNameFor([], "Muse (@shyoh)"), "muse-shyoh");
});

test("botCardPaths tries the owner a name writes, then the speaker's folder, then the old homes", () => {
  assert.deepEqual(areaRoutines.botCardPaths("areas", "Muse (@shyoh)", { owners: ["@seyi"] }).slice(0, 3), [
    "bots/shyoh/muse/about.md",
    "bots/seyi/muse/about.md",
    "bots/muse/about.md",
  ]);
  assert.deepEqual(areaRoutines.botCardPaths("areas", "Muse"), ["bots/muse/about.md", "areas/bots/muse/about.md", "areas/people/muse.md"]);
  assert.equal(areaRoutines.isBotCardPath("bots/shyoh/muse/about.md", "areas"), true);
  assert.equal(areaRoutines.isBotCardPath("bots/muse/mail/about.md", "areas"), false);
  assert.equal(areaRoutines.isBotCardPath("areas/bots/muse/about.md", "areas"), true);
  // The mail-name rule moved to its own module and areaBots still hands it out.
  assert.equal(areaBots.mailJoinName("Muse (@shyoh)"), "muse-shyoh");
});

/**
 * The characters and colours a bot with no picture of its own can be (Seyi, 2026-12-22), by the names an agent or a
 * person picks them by. A bot's card may say which: `character: plus sky`, or either word alone; what the card leaves
 * out comes from the bot's name. `manage area` writes the line (`apps/mcp/src/tools/notes/botSettings.js`) and the app draws
 * it (`apps/mobile/features/console/faces/botCharacter.ts`), so both read it here.
 *
 * Both lists are in the drawings' own order (`botCharacterShapes.ts`, `BOT_INKS`): add at the end, never reorder.
 * `#` is Tex's and is not one of them.
 */

const BOT_CHARACTER_NAMES = Object.freeze([
  ["bang", "!"], ["and", "&"], ["paren", "("], ["dash", "-"], ["dot", "."], ["bracket", "]"], ["star", "*"], ["colon", ":"],
  ["more", ">"], ["ask", "?"], ["at", "@"], ["dollar", "$"], ["percent", "%"], ["caret", "^"], ["plus", "+"], ["equals", "="],
  ["tilde", "~"], ["quote", '"'], ["tick", "'"], ["comma", ","], ["less", "<"], ["braces", "{}"],
].map(([name, mark]) => Object.freeze({ name, mark })));

const BOT_COLOR_NAMES = Object.freeze(["tomato", "tangerine", "marigold", "moss", "leaf", "teal", "sky", "plum", "orchid", "rose", "clay", "graphite"]);

const word = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");

/** A character's place in the list, by its name or its keyboard mark; -1 for neither. */
function characterIndex(value) {
  const said = word(value);
  return said === "" ? -1 : BOT_CHARACTER_NAMES.findIndex((each) => each.name === said || each.mark === said);
}

/** A colour's place in the list, by its name; -1 for no such colour. */
function colorIndex(value) {
  return BOT_COLOR_NAMES.indexOf(word(value));
}

/** What a card's `character:` line picks, as places in the two lists. A word that is neither is passed over. */
function parseCharacterLine(line) {
  const out = {};
  for (const each of word(line).split(/\s+/)) {
    const character = characterIndex(each);
    const color = colorIndex(each);
    if (character >= 0 && out.character === undefined) out.character = character;
    else if (color >= 0 && out.color === undefined) out.color = color;
  }
  return out;
}

/** The line for a pick, in names, so it is plain YAML: `plus sky`. "" for no pick. */
function characterLine({ character, color }) {
  return [BOT_CHARACTER_NAMES[character]?.name, BOT_COLOR_NAMES[color]].filter((each) => each !== undefined).join(" ");
}

/** A character and colour at random, a character none of `lines` (other cards' `character:` lines) has while one is free. */
function randomCharacter(lines = [], random = Math.random) {
  const taken = new Set(lines.map((line) => parseCharacterLine(line).character));
  const every = BOT_CHARACTER_NAMES.map((_, index) => index);
  const free = every.filter((index) => !taken.has(index));
  const from = free.length > 0 ? free : every;
  return { character: from[Math.floor(random() * from.length)], color: Math.floor(random() * BOT_COLOR_NAMES.length) };
}

module.exports = { BOT_CHARACTER_NAMES, BOT_COLOR_NAMES, characterIndex, characterLine, colorIndex, parseCharacterLine, randomCharacter };

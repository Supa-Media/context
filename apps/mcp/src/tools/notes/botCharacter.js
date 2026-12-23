/**
 * `manage area`'s `bot.character` and `bot.color`: what a bot is drawn as when it has no picture of its own (Seyi,
 * 2026-12-22). One line on its card, `character: plus sky` (`packages/shared/src/botCharacters.cjs`). Picking a character takes
 * the card's own picture away, since a picture always wins; a colour alone leaves the picture.
 */

import botCharacters from "../../../../../packages/shared/src/botCharacters.cjs";

const { BOT_CHARACTER_NAMES, BOT_COLOR_NAMES, characterIndex, characterLine, colorIndex, parseCharacterLine, randomCharacter } = botCharacters;

const RANDOM = "random";
const asks = (value) => typeof value === "string" && value.trim().toLowerCase() === RANDOM;

/**
 * The card lines for what was asked, `{ lines, words }`, or `{ error }`; null when neither was passed. `card` is the bot's
 * card now, if it has one, and `cards` every bot's, so a random pick is a character nobody else picked.
 */
export function characterLines(bot, card, cards) {
  const { character, color } = bot;
  if (character === undefined && color === undefined) return null;
  if (character === null && (color === undefined || color === null)) return { lines: [["character", null]], words: "with the character its name gives it" };
  if (character !== undefined && character !== null && (bot.avatar !== undefined || bot.avatar_dark !== undefined)) {
    return { error: "invalid: a bot is drawn as its picture or as a character. Pass bot.avatar or bot.character, not both, then try again." };
  }
  const pick = character === null ? {} : { ...parseCharacterLine(card?.props?.character) };
  if (asks(character)) {
    Object.assign(pick, randomCharacter((cards ?? []).filter((each) => each.path !== card?.path).map((each) => each.props?.character)));
  } else if (character !== undefined && character !== null) {
    pick.character = characterIndex(character);
    if (pick.character < 0) return { error: `invalid: bot.character is random, or one of ${BOT_CHARACTER_NAMES.map((each) => `${each.name} ${each.mark}`).join(", ")}. Pass its name or its mark, then try again.` };
  }
  if (color === null) delete pick.color;
  else if (asks(color)) pick.color = randomCharacter().color;
  else if (color !== undefined) {
    pick.color = colorIndex(color);
    if (pick.color < 0) return { error: `invalid: bot.color is random, or one of ${BOT_COLOR_NAMES.join(", ")}. Pick one, then try again.` };
  }
  const line = characterLine(pick);
  const lines = [["character", line === "" ? null : line]];
  if (character !== undefined && character !== null) lines.push(["avatar", null], ["avatar-dark", null]);
  return { lines, words: line === "" ? "with the character its name gives it" : `drawn as ${line}` };
}

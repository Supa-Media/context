/**
 * Every folder directly in the bots folder is a person's (Dev, 2026-11-29: "prevent this from happening in the
 * future"). Bots are grouped by whose they are, `bots/<owner>/<bot>/` (`botFolders.cjs`, 2026-11-28), so two people
 * may each have a Muse. Shyoh's Cursor bot beth-v2 then wrote its mail to Grok Bot as `bots/grok-bot/mail/beth-v2.md`,
 * the shape orient still described, and a folder named after a bot appeared beside `bots/seyi/` and `bots/shyoh/`.
 * Grok Bot's mail is `bots/seyi/grok-bot/mail/`, so nobody there ever read it.
 *
 * So a write, a mail note or a move that would start a new folder directly in the bots folder is refused unless that
 * folder is somebody's:
 *
 *   - it is already there (an owner's folder, or a bot's older flat `bots/<bot>/`, which keeps working);
 *   - it is the writer's own handle, now or a former one (`bots/seyi/...` written by @seyi);
 *   - a bot card here already says it belongs to that handle (moving Shyoh's Muse into `bots/shyoh/`);
 *   - the write is itself a card for that handle's bot, `bots/<owner>/<bot>/about.md` saying `belongs_to: "@<owner>"`
 *     (`manage area { bot }` making a bot for someone), or the older flat card of a bot that names nobody, when no bot
 *     here already answers to that name.
 *
 * A folder named after a bot is answered with that bot's own folder and the path to write instead; any other name with
 * how the folder is laid out. Only notes and cards the caller can see are read, so a refusal names nothing it could not
 * already read. Where the tree cannot be listed the write goes ahead: this keeps the folder tidy, it guards no access.
 */

import { canSee } from "../../privacy/engine.js";
import areaRoutines from "../../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { areasRootOf, botCards, speakersOf } from "./botCards.js";

const { botsHome } = areaRoutines;
const { cardName, cardOwner, cardByMailName, findBotCard, handleOf } = botFolders;

/** `belongs_to:` in a note's front matter, as a handle, or "". */
function belongsToOf(content) {
  const head = typeof content === "string" ? /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? "" : "";
  const said = /^belongs_to:[ \t]*["']?([^"'\r\n]*)["']?[ \t]*$/m.exec(head)?.[1] ?? "";
  return handleOf(said);
}

/** Whether a note's front matter makes it a bot's card (`bot:` or `kind: agent`, `botCards.js` `isBotProps`). */
function isAgentCard(content) {
  const head = typeof content === "string" ? /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? "" : "";
  return /^bot:[ \t]*\S/m.test(head) || /^kind:[ \t]*["']?agent["']?[ \t]*$/m.test(head);
}

/**
 * The refusal for writing `path` (a note, or with `folder` a folder moved there), or null when it starts no new
 * folder in the bots folder, or the folder it starts is somebody's. `content` is a written note's text. `verb` is
 * what was refused ("written", "moved").
 */
export async function botsRootRefusal(store, scope, rules, overrides, path, { content, folder = false, verb = "written" } = {}) {
  if (typeof path !== "string" || !path.includes("bots/") || typeof store?.treeEntries !== "function") return null;
  const areas = await areasRootOf(store).catch(() => "areas");
  const home = botsHome(areas);
  const target = folder ? `${path.replace(/\/+$/, "")}/` : path;
  if (!target.startsWith(`${home}/`)) return null;
  const parts = target.slice(home.length + 1).split("/");
  // A note right in the bots folder (`bots/about.md`) starts no folder.
  if (parts.length < 2 || parts[0] === "") return null;
  const root = parts[0];
  const rootFolder = `${home}/${root}/`;

  let keys;
  try {
    keys = (await store.treeEntries()).map((entry) => entry?.key).filter((key) => typeof key === "string");
  } catch {
    return null;
  }
  if (keys.some((key) => key.startsWith(rootFolder) && canSee(key, scope, rules, overrides))) return null;

  const handle = handleOf(root);
  const speakers = speakersOf(store);
  if (handle !== "" && speakers.includes(handle)) return null;
  // A new owner's card: `bots/<owner>/<bot>/about.md` saying it is that owner's.
  if (handle !== "" && parts.length === 3 && parts[2].toLowerCase() === "about.md" && belongsToOf(content) === handle) return null;

  const visible = (key) => canSee(key, scope, rules, overrides);
  const cards = await botCards(store, { root: areas, visible }).catch(() => []);
  if (handle !== "" && cards.some((card) => cardOwner(card) === handle)) return null;

  const rest = parts.slice(1).join("/");
  const found = findBotCard(cards, root, { speaker: speakers });
  const matches = found?.ambiguous ?? (found?.card ? [found.card] : [cardByMailName(cards, root)].filter(Boolean));
  // The older flat card of a bot that names nobody (`bots/<bot>/about.md`, what `manage area { bot }` makes for a
  // connection with no username), so long as no bot here already answers to that name.
  if (matches.length === 0 && parts.length === 2 && parts[1].toLowerCase() === "about.md" && isAgentCard(content) && belongsToOf(content) === "") return null;
  const layout = `the bots folder keeps one folder per person, ${home}/<owner>/<bot>/, and "${root}" is`;
  if (matches.length > 0) {
    const name = cardName(matches[0]);
    const fixes = matches.map((card) => (rest === "" ? `${card.folder}/` : `${card.folder}/${rest}`));
    const where = matches.length === 1 ? `${name}'s folder is ${matches[0].folder}/` : `the bots called ${name} are in ${matches.map((card) => `${card.folder}/`).join(" and ")}`;
    return `refused: ${layout} ${name}'s name, not a person's. ${where[0].toUpperCase()}${where.slice(1)}, so use ${fixes.join(" or ")} instead. Nothing was ${verb}.`;
  }
  const mine = speakers[0] ? speakers[0].slice(1) : "<your username>";
  return (
    `refused: ${layout} nobody's here. Put a bot's notes in its own folder, ${home}/<owner>/<bot>/ (yours are in ${home}/${mine}/), ` +
    `or make a bot with manage area { bot: { name } }. Nothing was ${verb}.`
  );
}

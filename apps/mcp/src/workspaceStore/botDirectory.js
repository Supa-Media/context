/**
 * The workspace object's own read of its bot cards, so the mail it watches and the routines it runs reach a bot by
 * the mail name its card says (`packages/shared/src/botFolders.cjs`; Dev2, 2026-11-28: bots grouped by owner). An
 * area's holder line names a bot (`Muse`, `Muse (@shyoh)`); its card says the mail name it signs with and its
 * webhook is kept under (`muse-shyoh`). A holder line with no card reaches the name's own mail name, as every bot did
 * before owner folders, so nothing changes for a workspace that has not moved its bots.
 *
 * The object answers to no session here (it is telling bots of new mail), so every card is read; nothing read here
 * is handed to a reader. What it keeps: nothing, beyond a moment's memo of the cards.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";

const { PEOPLE_FOLDER, botsHome, isBotCardPath, legacyBotsFolder } = areaRoutines;
const { botCardsOf, cardByMailName, findBotCard, mailNameFor } = botFolders;

/** How long one read of the cards answers for: a burst of mail lines reads them once. */
const MEMO_MS = 2_000;
/** Cards read at most: a workspace with more is read up to here. */
const MAX_CARDS = 500;

const isBot = (properties) => (typeof properties?.bot === "string" && properties.bot.trim() !== "") || properties?.kind === "agent";

/**
 * @param {{rows: any, facts: any, areasRoot: () => string | null, now?: () => number}} deps
 */
export function botDirectory({ rows, facts, areasRoot, now = Date.now }) {
  let memo = null;

  function cards() {
    const root = areasRoot();
    if (root === null || typeof rows?.filesUnder !== "function") return [];
    const at = now();
    if (memo !== null && memo.root === root && at - memo.at < MEMO_MS) return memo.cards;
    const people = `${root}/${PEOPLE_FOLDER}/`;
    const paths = [botsHome(root), legacyBotsFolder(root), `${root}/${PEOPLE_FOLDER}`]
      .flatMap((folder) => rows.filesUnder(`${folder}/`).map((row) => row.path))
      .filter((path) => typeof path === "string" && (isBotCardPath(path, root) || (path.startsWith(people) && !path.slice(people.length).includes("/"))))
      .slice(0, MAX_CARDS);
    const notes = [];
    if (paths.length > 0) {
      for (const each of facts.props({ paths: [...new Set(paths)] }, () => true).props ?? []) {
        if (each.sealed) continue;
        let properties;
        try {
          properties = JSON.parse(each.props ?? "null")?.properties ?? null;
        } catch {
          properties = null;
        }
        if (isBot(properties)) notes.push({ path: each.path, props: properties });
      }
    }
    const found = botCardsOf(notes, botsHome(root));
    memo = { root, at, cards: found };
    return found;
  }

  return {
    cards,
    /** The mail name an area's holder line (`Muse`, `Muse (@shyoh)`) reaches. */
    mailOf: (holder) => mailNameFor(cards(), holder),
    /** The card `holder` names, or null (none, or a name two owners share with neither named). */
    cardOf(holder) {
      const found = findBotCard(cards(), holder);
      return found?.card ?? null;
    },
    /** The card whose bot signs `mail`, or null. */
    cardOfMail: (mail) => cardByMailName(cards(), mail),
    /** Forget the memo (the tree changed). */
    forget() {
      memo = null;
    },
  };
}

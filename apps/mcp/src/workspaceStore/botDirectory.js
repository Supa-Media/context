/**
 * The workspace object's own read of its bot cards, so the mail it watches and the routines it runs reach a bot by
 * the mail name its card says (`packages/shared/src/botFolders.cjs`; Dev2, 2026-11-28: bots grouped by owner). An
 * area's holder line names a bot (`Muse`, `Muse (@shyoh)`); its card says the mail name it signs with and its
 * webhook is kept under (`muse-shyoh`). A holder line with no card reaches the name's own mail name, as every bot did
 * before owner folders, so nothing changes for a workspace that has not moved its bots.
 *
 * The object answers to no session here (it is telling bots of new mail), so every card is read; nothing read here
 * is handed to a reader. The cards come from their table (`botCards.js`); what is kept here is a moment's memo of them.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import mailRoles from "../../../../packages/shared/src/mailRoles.cjs";
import { botCardNotes, cardsRead, prepareBotCards } from "./botCards.js";
import { delegateOfPrincipal, texAssists } from "./principals.js";
import { FILE_SHAPES } from "./rows.js";

const { PEOPLE_FOLDER, botsHome, isBotCardPath, legacyBotsFolder } = areaRoutines;
const { botCardsOf, cardByMailName, findBotCard, mailNameFor } = botFolders;
const { seatOn } = mailRoles;

/** How long one read of the cards answers for: a burst of mail lines reads them once. */
const MEMO_MS = 2_000;

/**
 * `seats` is the `CONTEXT_DELEGATE_SEAT` setting ("on", or a list of handles; `mailRoles.cjs` `seatOn`): for a person
 * it leaves off, `seatOf` answers null and their areas read their own delegate lines, as before.
 *
 * @param {{sql?: any, rows: any, facts: any, areasRoot: () => string | null, seats?: () => string | undefined, now?: () => number}} deps
 */
export function botDirectory({ sql = null, rows, facts, areasRoot, seats = () => undefined, cutOver = () => null, texSits = () => false, botsOn = () => true, now = Date.now }) {
  let memo = null;
  const tabled = sql !== null && prepareBotCards(sql, facts);

  function cards() {
    const root = areasRoot();
    if (root === null || typeof rows?.filesUnder !== "function") return [];
    const at = now();
    if (memo !== null && memo.root === root && at - memo.at < MEMO_MS) return memo.cards;
    const notes = tabled ? botCardNotes(sql, root) : readNow(root);
    const all = botCardsOf(notes, botsHome(root));
    // With Bots off every bot is paused, whatever its card says (`botsSwitch.js`).
    const found = botsOn() ? all : all.map((card) => ({ ...card, props: { ...card.props, paused: "true" } }));
    memo = { root, at, cards: found };
    return found;
  }

  /** The cards read from the notes each time, for an object that keeps no table of them. */
  function readNow(root) {
    const people = `${root}/${PEOPLE_FOLDER}/`;
    const paths = [botsHome(root), legacyBotsFolder(root), `${root}/${PEOPLE_FOLDER}`]
      .flatMap((folder) => rows.filesUnder(`${folder}/`, null, null, FILE_SHAPES.PATHS).map((row) => row.path))
      .filter((path) => typeof path === "string" && (isBotCardPath(path, root) || (path.startsWith(people) && !path.slice(people.length).includes("/"))));
    return cardsRead(facts, paths);
  }

  const directory = {
    cards,
    /** The bots folder's own `daily_total:` line, as written (`botsTotal.js`), or null. Read each time: it holds money
     *  back, so a note that is there and can't be read throws rather than reading as no total. */
    dailyTotal() {
      return directory.botSettings()?.daily_total ?? null;
    },
    agentCacheFloor() {
      return directory.botSettings()?.agent_cache_floor ?? null;
    },
    helperCacheFloor() {
      return directory.botSettings()?.helper_cache_floor ?? null;
    },
    botSettings() {
      const root = areasRoot();
      if (root === null) return null;
      const path = `${botsHome(root)}/about.md`;
      if (rows.byPath(path) === null) return null;
      const note = facts.props({ paths: [path] }, () => true).props?.[0];
      if (note === undefined || note.sealed || note.props === null) throw new Error("the bots' total could not be read");
      return JSON.parse(note.props)?.properties ?? null;
    },
    /** The mail name an area's holder line (`Muse`, `Muse (@shyoh)`) reaches. */
    mailOf: (holder) => mailNameFor(cards(), holder),
    /** The card `holder` names, or null (none, or a name two owners share with neither named). */
    cardOf(holder) {
      const found = findBotCard(cards(), holder);
      return found?.card ?? null;
    },
    /** The card whose bot signs `mail`, or null. */
    cardOfMail: (mail) => cardByMailName(cards(), mail),
    /** Whether the org chart seats Tex as this person's assistant (`texAssistant.js`). */
    texSits,
    /**
     * The person's delegate seat as a mail name: their person card's `delegate:`, only when that bot is theirs
     * (`principals.js`), and only while the seat is on. Null otherwise. One seat per person (SUPA-194).
     */
    seatOf(handle) {
      // A person whose mail power names an assistant in the org chart is cut over: that assistant is the seat,
      // and their delegate lines are no longer read (`seats/assistantSeat.js`).
      const assistant = cutOver(handle, directory);
      if (assistant) return assistant;
      if (!seatOn(seats(), handle)) return null;
      // Tex answers no mail of its own: said, so an area's old delegate line is not read in its place (`holderOfArea`).
      if (texAssists({ bots: directory, facts, areasRoot }, handle)) return "tex";
      return delegateOfPrincipal({ bots: directory, facts, areasRoot }, handle);
    },
    /** Forget the memo (the tree changed). */
    forget() {
      memo = null;
    },
  };
  return directory;
}

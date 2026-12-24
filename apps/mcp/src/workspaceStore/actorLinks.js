/**
 * Which bot a position's `actor:` link names, by the card's identity rather than its path (SUPA-321;
 * `docs/decisions/identity-and-access/position-actor-links.md`).
 *
 * A link holds a path. When a bot's folder is renamed, the links to its card are rewritten behind the move, and some
 * never are (a note the mover may not see), so for a while the position names a path the card has left, and another
 * bot's card may stand there by then. Read by path alone, the seat would fall vacant, or go to the wrong bot.
 *
 * So the move itself is noted, by triggers on `ws_rows`: every way a row's path changes here (`ws.write.move`, a batch,
 * the trash, the control plane's push) writes the note in the same statement as the change.
 *
 * - `ws_actor_seen`: when a card left a path, each position note's text version then, and the card that path meant to
 *   it. While that text stands, its link means that card, wherever it is and whoever is at the old path now.
 * - `ws_card_left`: the last card to leave each path. A link saved after the move that still names the empty path (a
 *   rewrite overtaken by a second rename, an edit to another line) means that card; once another card stands there, it
 *   means the card it names.
 *
 * Only while CONTEXT_POSITION_ACTOR_LINKS is `on`; anything else drops the triggers and both tables, which are never
 * the only copy of anything a person wrote.
 */
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { wholeLinkPath } from "../projects/positionsFromNotes.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const hasTable = (sql, name) => all(sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", name)).length > 0;

/** A bot card's path, as SQL over a row called `row`. */
const isCard = (row) => `${row}.kind = 'file' AND ${row}.path >= 'bots/' AND ${row}.path < 'bots0' AND substr(${row}.path, -9) = '/about.md'`;

/**
 * A row's text version, as SQL over `ws_rows r`: its stored text's etag and when it was stored. The etag alone is a
 * hash of the text, so a note put back to words it once had would read as never having changed.
 */
export const TEXT_VERSION = `COALESCE(
  (SELECT o.etag || '@' || o.uploaded FROM objects o
   WHERE o.key = COALESCE(r.storage_key, CASE WHEN r.note_id IS NULL THEN NULL ELSE 'notes/' || r.note_id || '.md' END)),
  r.etag, '')`;

const TABLES = [
  "CREATE TABLE IF NOT EXISTS ws_actor_seen (position TEXT NOT NULL, version TEXT NOT NULL, path TEXT NOT NULL, card TEXT NOT NULL, PRIMARY KEY (position, version, path))",
  "CREATE TABLE IF NOT EXISTS ws_card_left (path TEXT PRIMARY KEY, card TEXT NOT NULL)",
];

// The conflict clauses are written out (`NOT EXISTS`, a delete first): inside a trigger, `OR IGNORE` can be overridden by
// the statement that fired it. The first card to leave a path is the one the position's text meant, so it is kept.
const TRIGGER = `CREATE TRIGGER IF NOT EXISTS ws_card_leaves AFTER UPDATE OF path, gone ON ws_rows
  WHEN OLD.gone = 0 AND ${isCard("OLD")} AND (NEW.path <> OLD.path OR NEW.gone <> 0)
  BEGIN
    DELETE FROM ws_actor_seen WHERE NOT EXISTS (
      SELECT 1 FROM ws_rows r WHERE r.id = ws_actor_seen.position AND r.gone = 0 AND ${TEXT_VERSION} = ws_actor_seen.version);
    INSERT INTO ws_actor_seen (position, version, path, card)
      SELECT r.id, ${TEXT_VERSION}, OLD.path, OLD.id FROM ws_rows r
      WHERE r.gone = 0 AND r.kind = 'file' AND r.path >= 'organization/positions/' AND r.path < 'organization/positions0'
        AND (substr(r.path, -9) = '/about.md' OR instr(substr(r.path, 24), '/') = 0)
        AND NOT EXISTS (SELECT 1 FROM ws_actor_seen s WHERE s.position = r.id AND s.version = ${TEXT_VERSION} AND s.path = OLD.path);
    DELETE FROM ws_card_left WHERE path = OLD.path;
    INSERT INTO ws_card_left (path, card) VALUES (OLD.path, OLD.id);
  END`;

/** Keep the move notes while the links are on, and nothing of them while they are off. */
export function prepareActorLinks(sql, on) {
  if (on) {
    for (const statement of [...TABLES, TRIGGER]) sql.exec(statement);
    return;
  }
  sql.exec("DROP TRIGGER IF EXISTS ws_card_leaves");
  sql.exec("DROP TABLE IF EXISTS ws_actor_seen");
  sql.exec("DROP TABLE IF EXISTS ws_card_left");
}

/** After the rows were replaced whole, no trigger saw what left a path: forget who left last. */
export function forgetCardsLeft(sql) {
  if (hasTable(sql, "ws_card_left")) sql.exec("DELETE FROM ws_card_left");
}

/**
 * `positionsFromNotes`' `actorOf` over this object: the mail name of the bot a position's link names, or null.
 * `rows` are the position notes' (`{path, id, version}`), `cardRows` the bot cards' (`{path, id}`), and `propsAt` a
 * card's front matter by path. Every card counts, seen by a reader or not, so a mail name two cards claim seats nobody.
 */
export function linkedActors(sql, { rows, cardRows, propsAt }) {
  const cards = botFolders.botCardsOf(
    cardRows
      .map(({ path }) => ({ path, props: propsAt(path) }))
      .filter(({ props }) => (typeof props?.bot === "string" && props.bot.trim() !== "") || props?.kind === "agent"),
    botFolders.BOTS_FOLDER,
  );
  const cardAt = new Map(cards.map((card) => [card.path, card]));
  const pathOf = new Map(cardRows.map((row) => [row.id, row.path]));
  const idAt = new Map(cardRows.map((row) => [row.path, row.id]));
  const rowAt = new Map(rows.map((row) => [row.path, row]));
  const claims = new Map();
  for (const card of cards) claims.set(botFolders.cardMailName(card), (claims.get(botFolders.cardMailName(card)) ?? 0) + 1);
  return ({ path }, actor) => {
    const target = wholeLinkPath(actor, path);
    const row = rowAt.get(path);
    if (target === null || row === undefined) return null;
    const id =
      all(sql.exec("SELECT card FROM ws_actor_seen WHERE position = ? AND version = ? AND path = ?", row.id, row.version, target))[0]?.card ??
      idAt.get(target) ??
      all(sql.exec("SELECT card FROM ws_card_left WHERE path = ?", target))[0]?.card;
    const card = cardAt.get(pathOf.get(id));
    const mail = card === undefined ? "" : botFolders.cardMailName(card);
    return mail !== "" && claims.get(mail) === 1 ? mail : null;
  };
}

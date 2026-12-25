/**
 * `{ask: "botCard"}`: which bot a check-in is for (`orient/judgeBotCard.js`), judged here because this object holds
 * every card, the ones the reader may not see among them. The answer says so of a card the reader may not see and
 * nothing in it; a card's path and mail name are given only of one the reader may see.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { CARD, judgeBotCard } from "../orient/judgeBotCard.js";
import { propsOf } from "../tree/props.js";

const { PEOPLE_FOLDER, botsHome, isBotCardPath, legacyBotsFolder } = areaRoutines;
const { botCardShape, botCardsOf, cardOwner, handleOf } = botFolders;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const strings = (value) => (Array.isArray(value) ? value.filter((each) => typeof each === "string") : []);
const isBot = (properties) => (typeof properties?.bot === "string" && properties.bot.trim() !== "") || properties?.kind === "agent";
/** A line on a card that is not one value (`mail_name: [a, b]`). An empty line reads as an empty list, and says nothing. */
const garbled = (value) => value !== undefined && typeof value !== "string" && !(Array.isArray(value) && value.length === 0);

/** @param {{sql: object, objects: object, notes: Function, parsed: Function, stale: Function, local: Function, read: Function, areasRoot: () => string | null}} facts */
export function botCardFacts({ sql, objects, notes, parsed, stale, local, read, areasRoot }) {
  /** One card's text as `{state, properties}`; `properties` null where nothing of it is known. */
  function textOf(note) {
    if (stale(note)) read(note);
    if (!local(note) || note.parsed !== note.etag) return { state: CARD.UNREAD, properties: null };
    if (!parsed(note)) {
      // Larger than the facts keep (`PROPS_BYTES`, `LINK_ROWS`): never "try again", since it stays so until it is cut.
      const body = objects.get(note.key, {})?.body;
      const props = body === undefined ? null : propsOf(new TextDecoder().decode(body));
      return { state: CARD.UNFIT, properties: props?.properties ?? null };
    }
    const row = all(sql.exec("SELECT props, sealed FROM ws_facts WHERE key = ?", note.key))[0];
    if (!row) return { state: CARD.UNREAD, properties: null };
    if (Number(row.sealed) === 1) return { state: CARD.UNFIT, properties: null };
    try {
      const properties = JSON.parse(row.props)?.properties ?? {};
      const wrong = [properties.mail_name, properties.holder, properties.belongs_to, properties.runs_on].some(garbled);
      return { state: wrong ? CARD.UNFIT : CARD.READ, properties };
    } catch {
      return { state: CARD.UNFIT, properties: null };
    }
  }

  /** Every card the workspace holds, each with how it read and whether `sees` lets this reader open it. */
  function cards(areas, sees) {
    const home = botsHome(areas);
    const people = `${areas}/${PEOPLE_FOLDER}/`;
    const under = (folder, only = "") => [...notes(`AND r.path >= ? AND r.path < ? ${only}`, `${folder}/`, `${folder}0`).values()];
    const rows = [
      ...[...new Set([home, legacyBotsFolder(areas)])].flatMap((folder) => under(folder, "AND r.path LIKE '%/about.md'")).filter((note) => isBotCardPath(note.path, areas)),
      ...under(people.slice(0, -1)).filter((note) => !note.path.slice(people.length).includes("/")),
    ];
    rows.sort((a, b) => (a.path < b.path ? -1 : 1));
    const texts = new Map(rows.map((note) => [note.path, textOf(note)]));
    // Whether `folder` is an owner's: a card one below it is that owner's, or doesn't say whose it is.
    const isOwners = (folder, slug) => rows.some((other) => {
      if (!other.path.startsWith(`${folder}/`) || botCardShape(other.path, home)?.owner !== slug) return false;
      return cardOwner({ ownerFolder: slug, props: texts.get(other.path).properties ?? {} }) === handleOf(slug);
    });
    const entries = [];
    for (const note of rows) {
      const { state, properties } = texts.get(note.path);
      const card = properties !== null && isBot(properties);
      // A person's card shares the `people/` folder, and an owner's folder may hold a note about itself.
      if (state !== CARD.UNREAD && properties !== null && !card) {
        const shape = botCardShape(note.path, home, () => false);
        if (note.path.startsWith(people)) continue;
        if (shape !== null && isOwners(shape.folder, shape.slug)) continue;
      }
      entries.push({ path: note.path, props: properties ?? {}, named: card && !garbled(properties.mail_name), state: properties !== null && !card ? (state === CARD.UNREAD ? state : CARD.UNFIT) : state, seen: sees(note.path) });
    }
    // Every card counts, one below a folder that has a card of its own too: `botCardsOf` would leave that one out, so
    // the two kinds are placed apart.
    const flat = (entry) => botCardShape(entry.path, home, () => false) !== null;
    const byPath = new Map(entries.map((entry) => [entry.path, entry]));
    return [entries.filter(flat), entries.filter((entry) => !flat(entry))].flatMap((group) => botCardsOf(group, home)).map((card) => {
      const { named, state, seen } = byPath.get(card.path);
      return { ...card, named, state, seen };
    });
  }

  return {
    /** `{served: true, verdict}` for `asked` on a connection bound as `bound`, whose person answers to `owners`. */
    botCard({ asked, bound, owners, clientId }, sees) {
      const areas = areasRoot() ?? "areas";
      const bindings = (Array.isArray(bound) ? bound : []).filter((each) => typeof each?.bot === "string" && each.bot !== "");
      const verdict = judgeBotCard({
        cards: cards(areas, sees),
        areas,
        asked: String(asked ?? "").trim(),
        bound: bindings,
        owners: strings(owners).map((name) => name.toLowerCase()),
        clientId: typeof clientId === "string" ? clientId : null,
      });
      return { served: true, verdict };
    },
  };
}

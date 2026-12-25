/**
 * Every bot card this connection can see, read once per call, so a bot's name is looked up for whoever says it
 * (`packages/shared/src/botFolders.cjs`; Dev2, 2026-11-28: "Bots grouped by owner"). Cards live in
 * `bots/<owner>/<bot>/about.md`, in the older `bots/<bot>/about.md`, and, for a workspace that has not moved them, in
 * the Areas folder's `bots/` and `people/`; all are read.
 *
 * Only paths the tree has are asked for, and a caller that has a clearance passes `visible`, so a card this
 * connection may not see is never named to it.
 */

import areaRoutines from "../../../../../packages/shared/src/areaRoutines.cjs";
import botFolders from "../../../../../packages/shared/src/botFolders.cjs";
import { factJobs, factProps } from "../../tree/facts.js";
import { folderEntries, objectLists } from "../../tree/level.js";
import fileKinds from "../../../../../packages/shared/src/fileKinds.cjs";

const { isNotePath } = fileKinds;

const { PEOPLE_FOLDER, botCardPaths, botsHome, isBotCardPath, legacyBotsFolder } = areaRoutines;
const { botCardsOf, cardByMailName, findBotCard } = botFolders;

/** A card is a bot's when it says `bot:` or `kind: agent` (a person's card in `people/` shares the shape). */
export function isBotProps(properties) {
  return (typeof properties?.bot === "string" && properties.bot.trim() !== "") || properties?.kind === "agent";
}

/** The folder doing the Areas job, `areas` where nothing says. */
export async function areasRootOf(store) {
  return await onceFor(store, "areas", async () => (await factJobs(store))?.jobs?.areas ?? "areas");
}

/**
 * `ask()`, asked once for a store marked `askOnce`: one press on Agent Mail (`live/mailActRoute.js`), which asks for the
 * cards, the seat and the areas folder beside its note, and whose send then finds them answered. Each question waits its
 * own turn at a busy workspace object, so questions asked in line add up (2026-12-25: a reply was 22 calls, 19 of them
 * one after another, 15.7 seconds at the median). Such a store lives for one request. A question that failed is not kept.
 */
export function onceFor(store, name, ask) {
  if (store?.askOnce !== true) return ask();
  const held = (store.askedOnce ??= new Map());
  if (!held.has(name)) {
    const pending = Promise.resolve().then(ask);
    held.set(name, pending);
    pending.catch(() => held.delete(name));
  }
  return held.get(name);
}

/**
 * `[{path, folder, slug, ownerFolder, props}]`: every bot card, owner folders and the older homes. Where the tree
 * cannot be listed, the cards `name` would be at in the older homes and in `owners`' folders (`botCardPaths`).
 * `listed: false` skips listing the tree and reads only those guessed paths, for a caller that only wants `owners`' own
 * card of `name` and is asked every few minutes (a bot's check-in, `orient/botCheck.js`).
 *
 * @param {object} store
 * @param {{root?: string, visible?: (path: string) => boolean, name?: string, owners?: string[], listed?: boolean}} [options]
 */
/** Every card path the tree lists under `areas` and its bots home, or throws where the tree cannot be listed. */
async function listedCardPaths(store, areas) {
  // Cards live in the bots folder and, older ones, in the areas folder's own `bots/` and `people/`: a narrow listing
  // reads those alone (`treeEntriesUnder`: a mail send, and orient under `mcp.orient-narrow-listing`), never the tree.
  const people = `${areas}/${PEOPLE_FOLDER}/`;
  let entries;
  if (store.cardLevels === true && objectLists(store)) {
    // A caller that lists for the cards alone (`cardLevels`: a bot run, a runner call, a mail send; orient's own
    // listing of these folders is read once for all it shows and stays as it is). Where the workspace's object
    // lists, each folder is asked only as deep as a card can be (`tree/level.js`
    // `folderEntries`): `bots/<owner>/<bot>/about.md` is three levels down, the older `bots/<bot>/about.md` two, a
    // person's card one. The bots folder whole is every note every bot ever wrote (@supa, 2026-12-24: 3,700 keys
    // judged to find a few dozen cards, on every bot run, mail send and runner call).
    const levels = [[botsHome(areas), 3], [legacyBotsFolder(areas), 2], [people.slice(0, -1), 1]];
    entries = (await Promise.all(levels.map(([folder, depth]) => folderEntries(store, folder, { depth })))).flat();
  } else {
    entries = typeof store.treeEntriesUnder === "function" ? await store.treeEntriesUnder([botsHome(areas), legacyBotsFolder(areas), people.slice(0, -1)]) : await store.treeEntries();
  }
  return entries
    .map(({ key }) => key)
    .filter((key) => typeof key === "string" && (isBotCardPath(key, areas) || (key.startsWith(people) && !key.slice(people.length).includes("/") && isNotePath(key))));
}

/**
 * The listed card paths and their properties, read once per orient call (flag `mcp.orient-batched-reads`, marked
 * `orientBatchedReads` on that call's own store view by `tools/dispatch.js`): area seats asked the same listing and
 * the same properties once per owner and assistant. `null` where nothing is remembered for this store.
 */
function rememberedCards(store, areas) {
  if (store?.orientBatchedReads !== true && store?.askOnce !== true) return null;
  const held = (store.orientCardReads ??= new Map());
  if (!held.has(areas)) {
    const pending = listedCardPaths(store, areas).then(async (paths) => ({ paths, facts: paths.length === 0 ? null : await factProps(store, paths) }));
    // A failed listing is not remembered: the next caller tries again, as it did before.
    pending.catch(() => held.delete(areas));
    held.set(areas, pending);
  }
  return held.get(areas);
}

export async function botCards(store, { root, visible = () => true, name, owners = [], listed = true, trace } = {}) {
  const areas = root ?? (await areasRootOf(store));
  let paths = null;
  let facts;
  if (listed && typeof store?.treeEntries === "function") {
    try {
      const remembered = rememberedCards(store, areas);
      if (remembered !== null) {
        const read = await remembered;
        paths = read.paths.filter((key) => visible(key));
        facts = read.facts;
      } else {
        paths = (await listedCardPaths(store, areas)).filter((key) => visible(key));
      }
    } catch {
      paths = null;
      facts = undefined;
    }
  }
  if (trace) trace.listed = paths !== null;
  if (paths === null) paths = typeof name === "string" && name.trim() !== "" ? botCardPaths(areas, name, { owners }).filter(visible) : [];
  if (trace) trace.paths = paths.length;
  if (paths.length === 0) return [];
  if (facts === undefined) facts = await factProps(store, paths);
  if (trace) trace.facts = facts !== null && facts !== undefined;
  const notes = [];
  for (const path of paths) {
    const properties = facts?.get(path)?.props?.properties;
    if (properties && isBotProps(properties)) notes.push({ path, props: properties });
  }
  return botCardsOf(notes, botsHome(areas));
}

/** The connection's own handle (`@shyoh`), who a name is looked up for. */
export function speakerOf(store) {
  const name = typeof store?.actor?.name === "string" ? store.actor.name.trim() : "";
  return name.startsWith("@") ? name : name === "" ? "" : `@${name}`;
}

/**
 * Every handle the connection's person answers to: the current one first, then the former usernames that stay theirs
 * (`username-changes.md`), so a card written as `belongs_to: "@old"` or kept in `bots/old/` is still theirs.
 */
export function speakersOf(store) {
  const now = speakerOf(store);
  const former = Array.isArray(store?.actor?.formerNames) ? store.actor.formerNames.filter((name) => typeof name === "string" && name.startsWith("@")) : [];
  return [...new Set([now, ...former].filter((name) => name !== "").map((name) => name.toLowerCase()))];
}

/** Whether `handle` (a card's `belongs_to:`) is this connection's person, by their name now or a former one. */
export function isSpeaker(store, handle) {
  const asked = typeof handle === "string" ? handle.trim().toLowerCase() : "";
  return asked !== "" && speakersOf(store).includes(asked.startsWith("@") ? asked : `@${asked}`);
}

/**
 * The card `name` is for this connection: `{card, cards}`, `{ambiguous, cards}` (a name two other owners share), or
 * `{card: null, cards}`. `byMail`: `name` is a mail name, which names its one bot whoever says it.
 */
export async function lookUpBot(store, name, { owner = "", visible, byMail = false } = {}) {
  const speaker = speakersOf(store);
  const cards = await botCards(store, { visible, name, owners: [owner, ...speaker].filter(Boolean) });
  if (byMail) {
    const mailed = cardByMailName(cards, name);
    if (mailed !== null) return { card: mailed, cards };
  }
  const found = findBotCard(cards, name, { speaker, owner });
  if (found?.ambiguous) return { ambiguous: found.ambiguous, cards };
  return { card: found?.card ?? null, cards };
}

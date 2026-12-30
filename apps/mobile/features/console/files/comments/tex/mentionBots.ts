/**
 * The workspace's bots in a comment's mention menu, after Tex and the people (Seyi, 2026-12-02: "can't tag bots in
 * note comments"). A bot is offered by the mail name its card signs (`@grok-bot`, `@muse-shyoh`), which is the name the
 * workspace object matches a tag against when it tells that bot (`apps/mcp/src/workspaceStore/commentTags.js`).
 *
 * And each person's delegate (projects/doc-collaboration, part 1): a person card (`<areas>/people/<handle>.md`) that
 * names a `delegate:` bot has their mentions go to that bot first, as the gateway routes them
 * (`apps/mcp/src/workspaceStore/commentReach.js` `delegateOf`), so the menu says "Goes to Grok Bot first".
 *
 * Its cards are read through the same folder cache the bots page reads (`pageCache.ts`): the bots folder beside the
 * Areas folder, the older one inside it, and the people folder. A workspace with no bots, or a read that fails, offers
 * none.
 */

import { useEffect, useState } from "react";
import { botShownName, cardMailName } from "@context/shared/src/botFolders.cjs";
import { isNotePath, withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import { cachedFolder, readFolder } from "../../folderPage/pageCache";
import { botCardsIn, botsFolder, cardSlug, legacyBotsFolder, peopleFolder } from "../../folderPage/areas/seat";
import { areasFolderNow } from "../../jobIcons/jobFoldersNow";
import type { Mentionable } from "./contract";

/** Each bot card among `notes` as a mention: `@<mail name>`, drawn with the name its card gives it. */
export function mentionBotsOf(root: string, notes: readonly ListNote[]): Mentionable[] {
  const cards = botCardsIn(root, notes);
  const seen = new Set<string>();
  const out: Mentionable[] = [];
  for (const card of cards) {
    const mail = cardMailName(card);
    if (mail === "" || mail === "tex" || seen.has(mail)) continue;
    seen.add(mail);
    out.push({ handle: `@${mail}`, name: botShownName(cards, card) || mail, kind: "bot" });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const word = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/**
 * Each person's delegate among `notes`, by handle (`seyi` → "Grok Bot"): a person card in the people folder naming a
 * `delegate:` bot, in the words that bot's card is drawn with when it has one here.
 */
export function mentionDelegatesOf(root: string, notes: readonly ListNote[], bots: readonly Mentionable[]): Map<string, string> {
  const people = `${peopleFolder(root)}/`;
  const out = new Map<string, string>();
  for (const note of notes) {
    if (!note.path.startsWith(people) || note.path.slice(people.length).includes("/") || !isNotePath(note.path)) continue;
    const kind = word(note.properties.kind);
    if (kind !== "" && kind !== "person") continue;
    const delegate = word(note.properties.delegate).replace(/^@/, "");
    if (delegate === "") continue;
    const handle = cardSlug(withoutTextExtension(note.path.slice(people.length)));
    const bot = bots.find((each) => cardSlug(each.handle) === cardSlug(delegate));
    out.set(handle, bot?.name ?? delegate);
  }
  return out;
}

/** `people` with each one's delegate named, for the menu's hint. */
export function withDelegates(people: readonly Mentionable[], delegates: ReadonlyMap<string, string>): Mentionable[] {
  if (delegates.size === 0) return [...people];
  return people.map((each) => {
    const delegate = each.kind === "bot" ? undefined : delegates.get(cardSlug(each.handle));
    return delegate === undefined ? each : { ...each, delegate };
  });
}

const foldersOf = (root: string) => [botsFolder(root), legacyBotsFolder(root), peopleFolder(root)];

function cachedNotes(source: FolderListSource | undefined, root: string): readonly ListNote[] {
  return foldersOf(root).flatMap((folder) => cachedFolder(source, folder)?.notes ?? []);
}

interface Cast {
  bots: Mentionable[];
  delegates: Map<string, string>;
  /** Every card was read, so a bot that isn't here isn't in this workspace. */
  known: boolean;
}

/** How long after a failed read of the cards to ask again: one bad moment must not leave the list without its bots until the app is reopened. */
const RETRY_MS = [2_000, 10_000, 30_000];

function castOf(root: string, notes: readonly ListNote[], known: boolean): Cast {
  const bots = mentionBotsOf(root, notes);
  return { bots, delegates: mentionDelegatesOf(root, notes, bots), known };
}

/** The bots `source`'s workspace has, as mentions, and each person's delegate: what the cache holds at once, then what a read brings. */
export function useMentionCast(source: FolderListSource | undefined): Cast {
  const root = areasFolderNow();
  const [cast, setCast] = useState<Cast>(() => castOf(root, cachedNotes(source, root), false));
  useEffect(() => {
    if (source === undefined) {
      setCast({ bots: [], delegates: new Map(), known: false });
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Held before the read: one that fails is kept in the cache as an empty folder.
    const held = foldersOf(root).map((folder) => cachedFolder(source, folder)?.notes ?? []);
    setCast(castOf(root, held.flat(), false));
    const read = async (attempt: number) => {
      const reads = await Promise.all(foldersOf(root).map((folder) => readFolder(source, folder).catch(() => null)));
      if (!live) return;
      const known = reads.every((each) => each?.complete === true);
      // An unfinished read adds to what was held; only a whole one replaces it.
      const notes = reads.flatMap((each, at) => {
        if (each?.complete === true) return each.notes;
        return [...new Map([...held[at]!, ...(each?.notes ?? [])].map((note) => [note.path, note])).values()];
      });
      setCast(castOf(root, notes, known));
      const wait = RETRY_MS[attempt];
      if (!known && wait !== undefined) timer = setTimeout(() => void read(attempt + 1), wait);
    };
    void read(0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [source, root]);
  return cast;
}

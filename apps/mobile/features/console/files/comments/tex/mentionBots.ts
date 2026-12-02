/**
 * The workspace's bots in a comment's mention menu, after Tex and the people (Seyi, 2026-12-02: "can't tag bots in
 * note comments"). A bot is offered by the mail name its card signs (`@grok-bot`, `@muse-shyoh`), which is the name the
 * workspace object matches a tag against when it tells that bot (`apps/mcp/src/workspaceStore/commentTags.js`).
 *
 * Its cards are read through the same folder cache the bots page reads (`pageCache.ts`): the bots folder beside the
 * Areas folder and the older one inside it. A workspace with no bots, or a read that fails, offers none.
 */

import { useEffect, useState } from "react";
import { botShownName, cardMailName } from "@context/shared/src/botFolders.cjs";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import { cachedFolder, readFolder } from "../../folderPage/pageCache";
import { botCardsIn, botsFolder, legacyBotsFolder } from "../../folderPage/areas/seat";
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
    out.push({ handle: `@${mail}`, name: botShownName(cards, card) || mail });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const foldersOf = (root: string) => [botsFolder(root), legacyBotsFolder(root)];

function cachedNotes(source: FolderListSource | undefined, root: string): readonly ListNote[] {
  return foldersOf(root).flatMap((folder) => cachedFolder(source, folder)?.notes ?? []);
}

/** The bots `source`'s workspace has, as mentions: what the cache holds at once, then what a read brings. */
export function useMentionBots(source: FolderListSource | undefined): Mentionable[] {
  const root = areasFolderNow();
  const [bots, setBots] = useState<Mentionable[]>(() => mentionBotsOf(root, cachedNotes(source, root)));
  useEffect(() => {
    if (source === undefined) {
      setBots([]);
      return;
    }
    let live = true;
    setBots(mentionBotsOf(root, cachedNotes(source, root)));
    void Promise.all(foldersOf(root).map((folder) => readFolder(source, folder).then((read) => read.notes).catch(() => [] as readonly ListNote[])))
      .then((reads) => {
        if (live) setBots(mentionBotsOf(root, reads.flat()));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [source, root]);
  return bots;
}

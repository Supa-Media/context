/**
 * Fills the bot directory (`botIdentity.ts`) from the workspace's bot cards, once for the console: the bots folder
 * beside the Areas folder, the older one inside it, through the same folder cache the mention menu and the bots page
 * read (`pageCache.ts`), then each card's logo (its `avatar:`, or `avatar-dark:` on a dark screen) read through the
 * card, which is its gate, as Agent Mail reads it (`useBotFaces.ts`). A workspace with no bots leaves
 * the directory empty and every surface draws what it drew before; a read that fails is asked for again.
 */

import { useAction } from "convex/react";
import { useEffect } from "react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { botShownName, cardMailName, cardName } from "@context/shared/src/botFolders.cjs";
import { parseCharacterLine, type CharacterPick } from "@context/shared/src/botCharacters.cjs";
import { useScheme } from "../../design/theme";
import type { FolderListSource, ListNote } from "../files/listBlock/model";
import { cachedFolder, readFolder } from "../files/folderPage/pageCache";
import { botCardsIn, botsFolder, legacyBotsFolder, peopleFolder } from "../files/folderPage/areas/seat";
import { areasFolderNow } from "../files/jobIcons/jobFoldersNow";
import { dataUrlFor } from "../files/imageBytes";
import { readPicture } from "./botPictures";
import { botKey, clearBots, setBotSrc, setBots, setBotScheme } from "./botIdentity";

const word = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Each bot card among `notes` as a directory entry: every word it answers to, and the logo its card names for `scheme`. */
export function directoryOf(root: string, notes: readonly ListNote[], scheme: "light" | "dark"): { name: string; keys: string[]; path: string; leaf: string; created: string; chosen: CharacterPick }[] {
  const cards = botCardsIn(root, notes);
  const seen = new Set<string>();
  const out: { name: string; keys: string[]; path: string; leaf: string; created: string; chosen: CharacterPick }[] = [];
  for (const card of cards) {
    const mail = cardMailName(card);
    if (mail === "" || mail === "tex" || seen.has(mail)) continue;
    seen.add(mail);
    const name = cardName(card) || mail;
    const dark = scheme === "dark" ? word(card.props?.["avatar-dark"]) : "";
    out.push({
      name,
      keys: [name, botShownName(cards, card), mail, word(card.slug)].filter((each) => botKey(each) !== ""),
      path: card.path,
      leaf: dark !== "" ? dark : word(card.props?.avatar),
      created: word(card.props?.created),
      chosen: parseCharacterLine(card.props?.character),
    });
  }
  return out;
}

const foldersOf = (root: string) => [botsFolder(root), legacyBotsFolder(root), peopleFolder(root)];

/** How long each further try waits for a folder that could not be read. */
const AGAIN_MS = [2_000, 10_000, 30_000];

/**
 * Reads every folder and hands `apply` all their notes. A folder that fails keeps what was cached for it and is asked
 * for again, so one lost read does not leave every bot without its face until the next reload.
 */
export async function readBotFolders(
  folders: readonly string[],
  read: (folder: string) => Promise<readonly ListNote[]>,
  cached: (folder: string) => readonly ListNote[],
  live: () => boolean,
  apply: (notes: readonly ListNote[]) => void,
): Promise<void> {
  const found = new Map<string, readonly ListNote[]>();
  let left = folders;
  for (let tries = 0; ; tries += 1) {
    const had = found.size;
    await Promise.all(left.map((folder) => read(folder).then((notes) => found.set(folder, notes)).catch(() => {})));
    if (!live()) return;
    if (found.size > had) apply(folders.flatMap((folder) => found.get(folder) ?? cached(folder)));
    left = folders.filter((folder) => !found.has(folder));
    const wait = AGAIN_MS[tries];
    if (left.length === 0 || wait === undefined) return;
    await new Promise((done) => setTimeout(done, wait));
    if (!live()) return;
  }
}

export function useBotDirectory(source: FolderListSource | undefined, workspaceId: string | null): void {
  const readNoteImage = useAction(api.functions.files.readNoteImage);
  const scheme = useScheme();
  const root = areasFolderNow();
  useEffect(() => setBotScheme(scheme), [scheme]);
  useEffect(() => {
    if (source === undefined || workspaceId === null) {
      clearBots();
      return;
    }
    let live = true;
    const apply = (notes: readonly ListNote[]) => {
      const found = directoryOf(root, notes, scheme);
      setBots(found.map((bot) => ({ name: bot.name, keys: bot.keys, pictured: bot.leaf !== "", created: bot.created, chosen: bot.chosen })));
      for (const bot of found) {
        if (bot.leaf === "") continue;
        const read = async () => {
          try {
            const image = await readNoteImage({ workspaceId: workspaceId as Id<"workspaces">, notePath: bot.path, leaf: bot.leaf });
            return dataUrlFor(image.bytes, image.contentType);
          } catch {
            return null;
          }
        };
        void readPicture({ key: `${workspaceId}|${bot.leaf}`, read }).then((src) => {
          if (live && src !== null) setBotSrc(bot.keys[0] ?? bot.name, src);
        });
      }
    };
    const cached = (folder: string) => cachedFolder(source, folder)?.notes ?? [];
    apply(foldersOf(root).flatMap(cached));
    void readBotFolders(foldersOf(root), (folder) => readFolder(source, folder).then((read) => read.notes), cached, () => live, apply);
    return () => {
      live = false;
    };
  }, [source, workspaceId, root, scheme, readNoteImage]);
}

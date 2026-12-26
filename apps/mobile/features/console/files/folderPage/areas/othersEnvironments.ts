import { environmentPathOf } from "@context/shared/src/botEnvironment.cjs";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import { environmentsIn, type EnvironmentSummary } from "./environments";
import { readNotesUnder } from "./useNotesUnder";

/** `bots/<owner>/<bot>/about.md`: the folder of owners, and the owner. */
const CARD = /^(.+)\/([^/]+)\/[^/]+\/about\.md$/;

/**
 * The environments the other people with bots here keep, each named as a card names it (`ada/web-app`), so this bot can
 * be put in one (docs/decisions/app-and-console/workspace-environments.md). Only notes the reader can open are listed,
 * and a folder that can't be read leaves its environments out.
 */
export async function othersEnvironments(source: FolderListSource, cardPath: string, cards: readonly ListNote[]): Promise<EnvironmentSummary[]> {
  const own = CARD.exec(cardPath);
  if (own === null) return [];
  const owners = new Set(cards.map((note) => CARD.exec(note.path)).filter((at) => at !== null && at[1] === own[1] && at[2] !== own[2]).map((at) => at![2]!));
  const found = await Promise.all([...owners].sort().map(async (owner) => {
    const folder = environmentPathOf(cardPath, `${owner}/x`)?.slice(0, -"/x.md".length) ?? null;
    if (folder === null) return [];
    const notes = await readNotesUnder(source, folder).catch(() => null);
    return environmentsIn(folder, notes ?? []).map((each) => ({ ...each, name: `${owner}/${each.name}` }));
  }));
  return found.flat();
}

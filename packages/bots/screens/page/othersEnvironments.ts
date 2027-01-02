import { environmentPathOf } from "@context/shared/src/botEnvironment.cjs";
import type { FolderListSource, ListNote, OwnerSearch } from "@context/bots/host/folder";
import { environmentsIn, type EnvironmentSummary } from "./environments";
import { readNotesUnder } from "./useNotesUnder";

type EnvironmentSource = FolderListSource & { searchOwners?: OwnerSearch };

/** `bots/<owner>/<bot>/about.md`: the folder of owners, and the owner. */
const CARD = /^(.+)\/([^/]+)\/[^/]+\/about\.md$/;

/** Whether `owner` is one of the workspace's people. Unasked or unanswered is a yes: a run asks again, and refuses. */
async function isHere(source: EnvironmentSource, owner: string): Promise<boolean> {
  const answer = await source.searchOwners?.("", [`@${owner}`]).catch(() => undefined);
  // Named without a handle, as a very large workspace's people are, nobody can be told apart.
  const handles = answer?.people.some((person) => person.value.startsWith("@")) === true;
  return answer === undefined || answer.truncated || !handles || answer.people.some((person) => person.value.toLowerCase() === `@${owner}`);
}

/**
 * The environments the other people with bots here keep, each named as a card names it (`ada/web-app`), so this bot can
 * be put in one (docs/decisions/app-and-console/workspace-environments.md). Only notes the reader can open are listed,
 * and a folder that can't be read leaves its environments out. Somebody who left the workspace lends nothing, so theirs
 * are left out too, wherever the people here can be asked for.
 */
export async function othersEnvironments(source: EnvironmentSource, cardPath: string, cards: readonly ListNote[]): Promise<EnvironmentSummary[]> {
  const own = CARD.exec(cardPath);
  if (own === null) return [];
  const owners = new Set(cards.map((note) => CARD.exec(note.path)).filter((at) => at !== null && at[1] === own[1] && at[2] !== own[2]).map((at) => at![2]!));
  const found = await Promise.all([...owners].sort().map(async (owner) => {
    const folder = environmentPathOf(cardPath, `${owner}/x`)?.slice(0, -"/x.md".length) ?? null;
    if (folder === null || !(await isHere(source, owner))) return [];
    const notes = await readNotesUnder(source, folder).catch(() => null);
    return environmentsIn(folder, notes ?? []).map((each) => ({ ...each, name: `${owner}/${each.name}` }));
  }));
  return found.flat();
}

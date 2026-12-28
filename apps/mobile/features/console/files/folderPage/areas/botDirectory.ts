/** The Bots directory only reads card fields. Opening a bot still uses its full, editable card. */
import { handleOf } from "@context/shared/src/botFolders.cjs";
import type { NoteRow } from "@context/sdk";
import type { FolderListSource, ListNote } from "../../listBlock/model";
import { BOTS_FOLDER, botCardsIn } from "./seat";
import type { Bot } from "./bots";

export type Query = NonNullable<FolderListSource["queryNotes"]>;
const FIELDS = [
  "kind", "bot", "holder", "belongs_to", "mail_name", "avatar", "avatar-dark", "runs_on",
  "system", "computer", "harness", "model", "environment", "billing", "plan", "daily_limit", "reach",
];

/** A page may end early due to the response byte limit. Only a null cursor ends a directory. */
export async function directoryRows(query: Query, folder: string, select: readonly string[] = FIELDS, current = () => true) {
  const rows: NoteRow[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await query({ folder, select, limit: 100, ...(cursor ? { cursor } : {}) });
    if (!current()) throw new Error("Directory changed");
    for (const row of page.rows) {
      if (!row.noteId || seen.has(row.noteId) || !row.path.startsWith(folder + "/")) throw new Error("Invalid note page");
      seen.add(row.noteId);
      rows.push(row);
    }
    if (page.nextCursor !== null && (!page.nextCursor || !page.rows.length || cursor === page.nextCursor)) throw new Error("Invalid cursor");
    cursor = page.nextCursor;
  } while (cursor !== null);
  return rows;
}

export function ownerFolder(me?: string) {
  const owner = handleOf(me);
  return owner ? BOTS_FOLDER + "/" + owner.slice(1) : null;
}

export async function viewer(source: FolderListSource) {
  const result = await source.searchOwners?.("", []);
  const identity = result?.people.find(person => person.isMe)?.value;
  return identity?.startsWith("@") ? handleOf(identity) || undefined : undefined;
}

/** An owner's ordinary about note must never turn them into a direct bot. */
export function cardsHere(root: string, folder: string, rows: readonly ListNote[]) {
  const paths = new Set(botCardsIn(root, rows).filter(card => card.folder.slice(0, card.folder.lastIndexOf("/")) === folder).map(card => card.path));
  return rows.filter(row => paths.has(row.path));
}

/** Refresh is a send. Check the directory again on demand, including the stable IDs of the cards the person saw. */
export function refreshTargets(root: string, folder: string, me: string, bots: readonly Bot[], rows: readonly ListNote[]) {
  if (ownerFolder(me) !== folder) return [];
  const owned = new Set(cardsHere(root, folder, rows).filter(row => {
    const owner = row.properties.belongs_to;
    return owner === undefined || (typeof owner === "string" && handleOf(owner) === me);
  }).map(row => row.path));
  return bots.filter(bot => bot.mine && owned.has(bot.card.path) && bot.mailFolder === bot.card.path.slice(0, -"/about.md".length) + "/mail");
}

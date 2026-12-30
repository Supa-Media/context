/**
 * What the app says before a copy, a move or an archive that would let somebody new open something, and what this
 * device can tell about that on its own. Pure words and lookups; the asking is `useOpeningNotice.ts`.
 */
import { openingSentence, type OpeningReaders, type OpeningShape } from "@context/shared/src/openingWords.cjs";
import { CHAT_HOMES_FOLDER } from "@context/shared/src/pinnedContext";
import { parentPath } from "../paths";
import { findEntry } from "../tree";
import { folderLabel } from "./copy";
import type { Listings } from "./types";

export type OpeningAction = "move" | "copy" | "archive";
export interface OpeningItem {
  readonly from: string;
  readonly to: string;
}
/** The server's answer (`lib/nodes/opening.ts`): `readers` is null for nobody new. */
export interface Opening {
  readonly readers: OpeningReaders | null;
  /** Why it can't be done, said instead of asking. */
  readonly refused?: string;
  /** An owner's copy will be private to owners, where some people can't open the original. */
  readonly kept?: boolean;
  /** Stands for exactly these people, for an owner: another value means the list has changed. */
  readonly seen?: string;
  /** Stands for who could open it before, for an owner's Undo. */
  readonly before?: string;
}
/** What is said without an answer: somebody may, and who isn't known. */
export const UNKNOWN_READERS: OpeningReaders = { chat: false, names: null, others: 0, all: false, leaves: null };

/** Said while it is found out, once that has taken a while. */
export const checkingLine = (count: number) => `Checking who can open ${count > 1 ? "these" : "it"}…`;

/** Said once such a copy or duplicate is made. No name in it: the line it is said on holds two lines. */
export const COPY_KEPT = "Copied. Only owners can open the copy, because some people there can't open the original.";

/** The dialog, as `Confirm` draws it. */
export interface OpeningNotice {
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
  /** Agreed to, and being checked once more: what to say if that takes a while. */
  readonly busy: string | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

const VERB = { move: "Move", copy: "Copy", archive: "Archive", duplicate: "Duplicate" } as const;
/** What the person pressed. A duplicate is a copy beside the original. */
export type OpeningCommand = keyof typeof VERB;

/** The one folder these go to, or null for several. */
function folderOf(items: readonly OpeningItem[]): string | null {
  const folder = parentPath(items[0]!.to);
  return items.every(({ to }) => parentPath(to) === folder) ? folder : null;
}

export function openingWords(command: OpeningCommand, readers: OpeningReaders, items: readonly OpeningItem[], isFolder: (path: string) => boolean) {
  const verb = VERB[command];
  const shape: OpeningShape = items.length > 1 ? "several" : isFolder(items[0]!.from) ? "folder" : "one";
  const folder = folderOf(items);
  const left = readers.leaves?.folder ?? null;
  const these = `${verb} ${items.length > 1 ? "these" : "this"}?`;
  return {
    title: command === "archive" || command === "duplicate" || folder === null ? these : `${verb} to ${folderLabel(folder)}?`,
    // Archived things go to folders of their own in the one Archive.
    body: openingSentence(command === "duplicate" ? "copy" : command, readers, { shape, places: command === "archive" || folder !== null ? 1 : 2, left: left === null ? null : folderLabel(left), beside: command === "duplicate" }),
    confirmLabel: verb,
  };
}

/** Who opens `folder`, as the loaded listings show it; `undefined` when they can't say. A folder not made yet has its parent's. */
function audienceOf(listings: Listings, folder: string): string | undefined {
  if (listings[folder] !== undefined) return listings[folder].folderDefault;
  if (folder === "") return undefined;
  const entry = findEntry(listings, folder);
  if (entry !== null) return entry.visibility;
  const parent = parentPath(folder);
  const beside = listings[parent];
  if (beside !== undefined) return beside.truncated ? undefined : beside.folderDefault;
  const above = audienceOf(listings, parent);
  // Under a folder that is itself not there yet, nothing can be set.
  return above !== undefined && listings[parent] === undefined && findEntry(listings, parent) === null ? above : undefined;
}

const inChat = (path: string) => path === CHAT_HOMES_FOLDER || path.startsWith(`${CHAT_HOMES_FOLDER}/`);

/** Every item goes where only owners can open it, so nobody new can: no question to ask, and none to wait for. */
export function staysPrivate(listings: Listings, items: readonly OpeningItem[]): boolean {
  return items.every(({ to }) => !inChat(to) && audienceOf(listings, parentPath(to)) === "private");
}

/**
 * Without an answer from the server: could this let somebody new open something? Said to be so unless the listings show
 * it isn't, since "the team" on both sides can still be different people.
 */
export function mayOpenWider(listings: Listings, action: OpeningAction, items: readonly OpeningItem[]): boolean {
  return items.some((item) => {
    if (parentPath(item.from) === parentPath(item.to) && action !== "copy") return false;
    if (staysPrivate(listings, [item])) return false;
    const entry = findEntry(listings, item.from);
    if (entry === null) return true;
    // A note moved with a setting of its own keeps it.
    if (entry.kind === "file" && entry.exception && action !== "copy") return false;
    const there = audienceOf(listings, parentPath(item.to));
    // One named list is the same people wherever it is; "team" isn't.
    return !(entry.kind === "file" && there !== undefined && there !== "team" && there === entry.visibility);
  });
}

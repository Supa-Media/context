/** Types for `botFolders.cjs`; see that file for the reasons. */

export interface BotCard {
  path: string;
  folder: string;
  slug: string;
  /** The owner folder's name (`shyoh`), null for an older `bots/<bot>/` card. */
  ownerFolder: string | null;
  props: Record<string, unknown>;
}

export declare const BOTS_FOLDER: "bots";
export declare function folderSlug(name: unknown): string;
export declare function handleOf(owner: unknown): string;
export declare function shortName(name: unknown): string;
export declare function parseBotRef(raw: unknown): { name: string; owner: string | null };
export declare function botRef(name: string, owner: string | null | undefined): string;
export declare function botCardShape(path: unknown, botsHome: string, isOwnerFolder?: (folder: string) => boolean): { owner: string | null; slug: string; folder: string } | null;
export declare function botCardsOf(notes: ReadonlyArray<{ path: string; props?: Record<string, unknown> | null }>, botsHome: string): BotCard[];
export declare function cardOwner(card: BotCard | null | undefined): string;
export declare function cardMailName(card: BotCard | null | undefined): string;
export declare function cardName(card: BotCard | null | undefined): string;
export declare function answersTo(card: BotCard, name: unknown): boolean;
export declare function findBotCard(cards: readonly BotCard[], raw: unknown, options?: { speaker?: string | readonly string[]; owner?: string }): { card: BotCard } | { ambiguous: BotCard[] } | null;
export declare function cardByMailName(cards: readonly BotCard[], mail: unknown): BotCard | null;
export declare function newBotMailName(cards: readonly BotCard[], name: string, owner: string | null | undefined): string;
export declare function sameOwnerClash(cards: readonly BotCard[], name: string, owner: string | null | undefined): string | null;
export declare function nameShared(cards: readonly BotCard[], card: BotCard): boolean;
export declare function botShownName(cards: readonly BotCard[], card: BotCard): string;
export declare function botOwnerLine(cards: readonly BotCard[], card: BotCard): string;
export declare function newCardPath(botsHome: string, name: string, owner: string | null | undefined): string;
export declare function mailNameFor(cards: readonly BotCard[], holder: unknown, speaker?: string): string;
export declare function mailNameTaken(cards: readonly BotCard[], card: BotCard): BotCard | null;

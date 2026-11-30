/** Types for `guestNames.cjs`; see that file. */

export interface GuestName {
  guest: string;
  name: string;
  aliases?: string[];
}
export interface MemberAliases {
  member: string;
  aliases: string[];
}
export interface GuestNumber {
  guest: string;
  phone: string;
}
export interface NameEntryOptions {
  by?: string;
  turn?: string | null;
  at?: number;
}
export interface NamesLedger {
  read(chat: string, options: { before: number; kinds: string[]; limit: number }): Promise<{ entries?: unknown[] } | null | undefined>;
}
export declare const GUEST: RegExp;
export declare const PHONE: RegExp;
export declare const HANDLE: RegExp;
export declare const MAX_NAMES: number;
export declare const MAX_ALIASES: number;
export declare function guestNameEntry(guest: string, name: string, options?: NameEntryOptions): Record<string, unknown>;
export declare function guestNamesFrom(entries: unknown): GuestName[];
export declare function memberNameEntry(member: string, name: string, options?: NameEntryOptions): Record<string, unknown>;
export declare function memberAliasesFrom(entries: unknown): MemberAliases[];
export declare function readChatNames(ledger: NamesLedger | null | undefined, chat: string): Promise<{ guests: GuestName[]; members: MemberAliases[] }>;
export declare function readGuestNames(ledger: NamesLedger | null | undefined, chat: string): Promise<GuestName[]>;
export declare function readGuestNumbers(ledger: NamesLedger | null | undefined, chat: string): Promise<GuestNumber[] | null>;

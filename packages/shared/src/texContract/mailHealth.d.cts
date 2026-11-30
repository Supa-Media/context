/** Types for `mailHealth.cjs`; see that file. */

export type Mailbox = { address: string; state: string; lastSyncedAt?: number; tell?: boolean };

export declare const NEEDS_PERSON: Set<string>;
export declare const WORTH_SAYING: Set<string>;
export declare function readMailHealth(store: unknown): Promise<Mailbox[]>;
export declare function since(at: unknown, now: number): string;
export declare function mailboxLine(mailbox: Mailbox, now: number, options?: { v2?: boolean }): string | null;
export declare function orientMailSection(mailboxes: Mailbox[], now: number, options?: { v2?: boolean }): string | null;

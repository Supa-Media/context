/** Types for `mailEntries.cjs`; see that file. */

export type MailVerdict = { verdict: string; why: string; answer?: string };

export declare const MAX_LINE: number;
export declare function newId(): string;
export declare function squash(value: unknown): string;
export declare function cut(value: unknown, max: number): string;
export declare function turnOf(turn: unknown): { turn?: string };
export declare function heldCheckId(askId: unknown): string;
export declare function mailEntry(email: unknown, fields: Record<string, unknown>): Record<string, unknown>;
export declare function mailVerdict(checked: unknown, options?: { held?: boolean; sent?: boolean }): MailVerdict;
export declare function recordMail(session: unknown, email: unknown, verdict: MailVerdict & { ask?: string | null }): void;

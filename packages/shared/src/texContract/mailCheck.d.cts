/** Types for `mailCheck.cjs`; see that file. */

export type CheckedEmail = { to: string[]; cc: string[]; subject: string; body: string; forward?: boolean };
export type MailVerdict = { verdict: "yes" | "no" | "unasked" | "unsure"; reason: string; answer?: string };
export declare const CHECKED_TURNS: number;
export declare const MAIL_CHECK_SYSTEM: string;
export declare function checkerAsk(conversation: string, email: CheckedEmail): string;
export declare function checkerQuestion(question: string, quoted?: { tapback?: string | null; words?: string } | null): string;
export declare function conversationFor(history: Array<{ role?: string; text?: string }>, question: string): string;
export declare function draftFor(email: CheckedEmail): string;
export declare function readVerdict(text: unknown): { verdict: MailVerdict["verdict"]; reason: string };
export declare function verdictOf(text: unknown): MailVerdict;

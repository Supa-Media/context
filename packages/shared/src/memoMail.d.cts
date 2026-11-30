/** Types for `memoMail.cjs`. */
import type { MailEvent } from "./mail.cjs";

export declare const FLAG: "read_only";
export interface MemoWho {
  person?: string | null;
  bots?: ReadonlyArray<{ bot?: string; name?: string }>;
}
export declare function frontMatter(text: unknown): Record<string, string>;
export declare function isReadOnly(text: unknown): boolean;
export declare function addedMail(stored: string | null | undefined, next: string | null | undefined): MailEvent[];
export declare function areaAboutPaths(path: unknown): string[];
export declare function postersOf(properties: unknown): string[] | null;
export declare function postersFromAbouts(abouts: ReadonlyArray<string | null | undefined>): string[] | null;
export declare function mayPost(posters: ReadonlyArray<string> | null, who: MemoWho | null): boolean;
export declare function postersWords(posters: ReadonlyArray<string> | null): string;
export declare function memoAsked(stored: string | null | undefined, next: string | null | undefined): boolean;
export declare function memoRefusal(args: {
  stored: string | null | undefined;
  next: string | null | undefined;
  posters: ReadonlyArray<string> | null;
  who: MemoWho | null;
}): string | null;

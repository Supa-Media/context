/** Types for `starterNotes.cjs`: the starter note a new personal workspace opens with, and the three it used to (SUPA-205). */

export type StarterKind = "web" | "tex";
export type StarterId = "welcome" | "work" | "people" | "ask";

export declare const STARTER_FLAG: "notes.starter-notes";
export declare const STARTER_KEY: "starter";
export declare const STARTER_KINDS: readonly StarterKind[];
export declare const STARTERS: readonly { id: StarterId; title: string; path: string }[];
export declare const STATUS: Readonly<Record<StarterKind, Readonly<Record<StarterId, string>>>>;
export declare const FIRST_LINE: Readonly<Record<StarterKind, Readonly<Record<Exclude<StarterId, "welcome">, string>>>>;
export declare const PLACEHOLDER: Readonly<{ work: string; people: string }>;
export declare const ASK_BUTTON: string;
export declare const MAX_FILL_LINES: number;

export declare function renderStarter(id: StarterId, kind: StarterKind, items?: readonly string[]): string;
export declare function starterFiles(kind: StarterKind, layout: { standardFolders: boolean }): { key: string; body: string }[];
export declare function starterKindOf(text: string | null | undefined): StarterKind | null;
export declare function starterIdOf(path: string): StarterId | null;
export declare function isUntouchedTexStarter(id: StarterId, text: string): boolean;
export declare function starterFillFromAbout(aboutText: string | null | undefined): { work: string[]; people: string[] };
export declare function filledStarter(id: StarterId, current: string, items: readonly string[]): string;

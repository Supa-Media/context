/** Types for `openingWords.cjs`; see that file for the words and the reasons. */

export interface OpeningReaders {
  /** It goes into a group chat's folder. */
  readonly chat: boolean;
  /** Up to three people or groups; `null` where the person may not be told who. */
  readonly names: readonly string[] | null;
  readonly others: number;
  /** Each of them can open everything in it. */
  readonly all: boolean;
  /** What it leaves, where that isn't open to the whole team: one folder, or null for several. */
  readonly leaves: { readonly folder: string | null } | null;
}
export type OpeningShape = "one" | "folder" | "several";

export declare function peopleLine(names: readonly string[], others: number): string;
export declare function openingSentence(
  action: "move" | "copy" | "archive",
  readers: OpeningReaders,
  about: { readonly shape: OpeningShape; readonly places?: number; readonly left?: string | null; readonly beside?: boolean },
): string;

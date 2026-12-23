/** Types for `botCharacters.cjs`; see that file for the reasons. */

export interface CharacterPick {
  /** A place in `BOT_CHARACTER_NAMES`. */
  readonly character?: number;
  /** A place in `BOT_COLOR_NAMES`. */
  readonly color?: number;
}

export declare const BOT_CHARACTER_NAMES: readonly { readonly name: string; readonly mark: string }[];
export declare const BOT_COLOR_NAMES: readonly string[];
export declare function characterIndex(value: unknown): number;
export declare function colorIndex(value: unknown): number;
export declare function parseCharacterLine(line: unknown): CharacterPick;
export declare function characterLine(pick: CharacterPick): string;
export declare function randomCharacter(lines?: readonly unknown[], random?: () => number): Required<CharacterPick>;

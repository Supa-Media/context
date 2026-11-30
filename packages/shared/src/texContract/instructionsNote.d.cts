/** Types for `instructionsNote.cjs`; see that file for the reasons. */
export declare const INSTRUCTIONS_PATH: "tex/instructions.md";
export declare const MAX_INSTRUCTIONS: number;
export declare const TRUNCATED_MARK: string;
export type TexUpdates = "off" | "planOnly" | "normal";
export declare const TEX_UPDATES: readonly TexUpdates[];
export type QuickPick = { readonly id: string; readonly label: string; readonly family: string; readonly line: string };
export declare const QUICK_PICKS: readonly QuickPick[];
export type InstructionsNote = { instructions: string; updates?: TexUpdates; before?: string; broken?: true };
export declare function parseInstructionsNote(text: unknown): InstructionsNote;
export declare function formatInstructionsNote(note?: { instructions?: string; updates?: TexUpdates; before?: string }): string;
export type InstructionsChange = { pick?: string; add?: string; remove?: string; replace?: string; clear?: boolean; undo?: boolean };
export declare function applyInstructionsChange(
  kept: { instructions?: string; before?: string } | null | undefined,
  change: InstructionsChange,
): { instructions: string; before?: string } | { refused: "bad_request" | "too_long" | "nothing_to_undo" };
export declare function instructionsForPrompt(instructions: unknown): string;

export type ToolCall = (name: string, args: Record<string, unknown>) => Promise<unknown>;
export declare function readInstructions(call: ToolCall): Promise<({ found: true; etag: string | null } & InstructionsNote) | { found: false }>;
export declare function setInstructions(call: ToolCall, change: InstructionsChange, fallback?: string): Promise<{ ok: true; instructions: string } | { ok: false; error: string }>;
export declare function importInstructions(call: ToolCall, copy: unknown): Promise<"created" | "skipped" | "empty" | "error">;

/** Types for `attention.cjs`; see that file. */

export type AttentionSettings = { tolerance: string; mute: string[]; paused: boolean };

export declare const ATTENTION_FOLDER: string;
export declare const ATTENTION_SETTINGS_PATH: string;
export declare const URGENCIES: string[];
export declare const TOLERANCES: string[];
export declare const DEFAULT_TOLERANCE: string;
export declare const MAX_MESSAGE_CHARS: number;
export declare const MAX_WHY_CHARS: number;
export declare const WAITING: string;
export declare function readAttentionSettings(text: unknown): AttentionSettings;
export declare function mutedWord(settings: AttentionSettings, ...texts: unknown[]): string | null;
export declare function heldBecause(settings: AttentionSettings, ping: { urgency: string; message?: string; why?: string; from?: string }): string | null;
export declare function oneLine(text: unknown, max: number): string;
export declare function pingId(): string;
export declare function attentionPath(now: number, timeZone: string): string;
export declare function attentionHeading(now: number, timeZone: string): string;
export declare function attentionEntry(entry: { id: string; now: number; timeZone: string; from: string; urgency: string; message: string; why?: string; status: string }): string;

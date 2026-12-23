/** Types for `settingsNotes.cjs`; see that file. */

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
type Done = { ok: true } | { ok: false; error: string };

export declare const HEARTBEAT_SETTINGS_PATH: string;
export declare const HOUSEKEEPING_SETTINGS_PATH: string;
export declare const DREAMS_SETTINGS_PATH: string;
export declare const SWITCH_PATHS: Readonly<{ housekeeping: string; dreams: string }>;
export declare function switchedOff(text: unknown): boolean;
export declare function fail(error: string): { ok: false; error: string };
export declare function atName(name: unknown): string;
export declare function ctx(context: unknown): { context?: string };
export declare function textOf(result: unknown): string;
export declare function refusalOf(result: unknown): string;
export declare function readNote(call: Call, path: string, context: string | null): Promise<{ etag: string | null; note: string } | null>;
export declare function writeNote(call: Call, path: string, content: string, expectedEtag: string | null, context: string | null): Promise<Done>;
export declare function archiveNote(call: Call, path: string, expectedEtag: string, context: string | null): Promise<Done>;
export declare function splitNote(text: unknown): { front: string[] | null; body: string };
export declare function joinNote(front: string[] | null, body: string): string;
export declare function setKey(front: string[], key: string, value: string | null): string[];
export declare function withFrontKey(text: string, key: string, value: string | null): string;
export declare function readCheckinSettings(call: Call): Promise<{ looksAt: string[]; paused: boolean; quietHours?: string; times?: number[] }>;
export declare function readSwitches(call: Call): Promise<{ housekeeping: boolean; dreams: boolean }>;
export declare function switchSet(call: Call, name: string, on: boolean): Promise<Done>;
export declare function frontSet(call: Call, path: string, key: string, value: string | null): Promise<Done>;

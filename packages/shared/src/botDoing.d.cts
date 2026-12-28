/** Types for `botDoing.cjs`; see that file for the reasons. */
export declare const DOING: Readonly<Record<string, string>>;
export declare const WAITING: string;
export declare function doingOf(tool: unknown, action: unknown): string | null;

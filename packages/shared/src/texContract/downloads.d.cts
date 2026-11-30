/** Types for `downloads.cjs`; see that file. */

export type KeptFile = { name: string; type: string; size: number; data: string };
export type Kept = { id: string; name: string; type: string; size: number; keptFor: string };

export declare const DOWNLOADS_PREFIX: string;
export declare const LONG_KEEP_BYTES: number;
export declare const LONG_KEEP_MS: number;
export declare const SHORT_KEEP_MS: number;
export declare const MAX_DOWNLOAD_BYTES: number;
export declare function downloadName(raw: unknown, fallback?: string): string;
export declare function isDownloadId(value: unknown): boolean;
export declare function keepDownload(store: unknown, file: unknown, options?: { now?: number }): Promise<Kept | { error: string }>;
export declare function readDownload(store: unknown, rawId: unknown, options?: { now?: number }): Promise<{ file: KeptFile } | { error: string }>;
export declare function sweepDownloads(store: unknown, now?: number): Promise<number>;

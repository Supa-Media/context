export declare const CLEAN_URLS_FLAG: "urls.clean-urls";
export declare const CLEAN_URLS_ENV_VAR: "CLEAN_URLS";
export declare const CLEAN_URL_CONFLICT_NAMES: readonly [
  "agents",
  "grokbot",
  "claude",
  "shared-ai-memory",
  "drawing-assets",
  "texts-simulator",
];
export declare const PROTECTED_TOP_LEVEL_SEGMENTS: ReadonlySet<string>;

export declare function isCleanUrlsEnvOn(env: Record<string, unknown> | null | undefined): boolean;
export declare function isProtectedTopLevelSegment(segment: string): boolean;
export declare function normalizeWorkspaceSlug(raw: string): string | null;
export declare function normalizeUrlSegment(raw: string): string | null;
export declare function normalizeNotePath(rawPath: string): string | null;
export declare function cleanSitePath(workspace: string, routePath?: string | null): string | null;
export declare function cleanConsolePath(
  workspace: string,
  notePath?: string | null,
  anchor?: string | null,
): string | null;
export declare function cleanConsoleUrl(
  origin: string,
  workspace: string,
  notePath?: string | null,
  anchor?: string | null,
): string | null;
export declare function hasPercentEncoding(value: string): boolean;

export declare const RESERVED_CONSOLE_ROOT_SEGMENTS: ReadonlySet<string>;
export interface CleanPathIndex {
  toClean: ReadonlyMap<string, string>;
  toStored: ReadonlyMap<string, string>;
}
export type CleanPathEntry = string | { path: string; kind: string };
export declare function isLosslessNotePath(storedPath: string): boolean;
export declare function isUrlSafeStoredPath(storedPath: string): boolean;
export declare function buildCleanPathIndex(
  entries: Iterable<CleanPathEntry> | null | undefined,
): CleanPathIndex;
export declare function cleanNotePathFor(
  index: CleanPathIndex | null | undefined,
  storedPath: string,
): string | null;
export declare function resolveCleanNotePath(
  index: CleanPathIndex | null | undefined,
  requested: string,
): string | null;
export declare function consolePathWithoutIndex(
  workspace: string,
  storedPath: string,
  anchor?: string | null,
): string | null;

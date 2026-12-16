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

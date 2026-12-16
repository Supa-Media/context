import {
  CLEAN_URLS_FLAG,
  cleanConsolePath,
  cleanSitePath,
  isProtectedTopLevelSegment,
  normalizeNotePath,
  normalizeWorkspaceSlug,
} from "@context/shared/src/cleanUrls.cjs";
import { useFlagWhereConnected } from "../flags/useFlag";

/**
 * Env override for anonymous/public surfaces where no Convex session exists.
 * Off by default (`EXPO_PUBLIC_CLEAN_URLS` must be explicitly `"on"`).
 */
export function isCleanUrlsEnvOn(): boolean {
  return typeof process !== "undefined" && process.env?.EXPO_PUBLIC_CLEAN_URLS === "on";
}

/**
 * Whether Clean URLs (SUPA-233 Option A) are active for the current viewer.
 * Off by default until `"urls.clean-urls"` is enabled in feature flags or
 * `EXPO_PUBLIC_CLEAN_URLS="on"` is set.
 */
export function useCleanUrls(): boolean {
  const flag = useFlagWhereConnected(CLEAN_URLS_FLAG);
  return flag || isCleanUrlsEnvOn();
}

export {
  CLEAN_URLS_FLAG,
  cleanConsolePath,
  cleanSitePath,
  isProtectedTopLevelSegment,
  normalizeNotePath,
  normalizeWorkspaceSlug,
};

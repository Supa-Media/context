import { useOptionalGlobalSearchParams } from "@context/bots/host/shell";
import { environmentFromQuery } from "./environments";

/**
 * The environment a secret link names (`?environment=web-app`, `bot_run`'s secret-link), read off the console's
 * address, or null. Global params: the Bots page sits under the route that owns the query.
 */
export function useGoogleLogin() {
  const q=useOptionalGlobalSearchParams();
  return q.connect==="antigravity" && typeof q.loginId==="string" && /^[a-f0-9]{32}$/.test(q.loginId)?q.loginId:null;
}

export function useLinkedCodex() {
  return useOptionalGlobalSearchParams().connect === "codex";
}

export function useLinkedOpenRouter() {
  return useOptionalGlobalSearchParams().provider === "openrouter";
}

export function useLinkedEnvironment(): string | null {
  return environmentFromQuery(useOptionalGlobalSearchParams().environment);
}

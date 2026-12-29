import { environmentFromQuery } from "./environments";

type QueryHook = () => Record<string, string | string[] | undefined>;
const NO_QUERY: QueryHook = () => ({});

/*
  Loaded here rather than imported: the Bots page is mounted in many places that have no router (fixtures and the
  console tests), as `aside/openPanelApp.ts` loads it on a press; there the page reads no link.
*/
const useRouteParams: QueryHook = (() => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require("expo-router") as Partial<{ useGlobalSearchParams: QueryHook }>).useGlobalSearchParams ?? NO_QUERY;
  } catch {
    return NO_QUERY;
  }
})();

/**
 * The environment a secret link names (`?environment=web-app`, `bot_run`'s secret-link), read off the console's
 * address, or null. Global params: the Bots page sits under the route that owns the query.
 */
export function useGoogleLogin() {
  const q=useRouteParams();
  return q.connect==="antigravity" && typeof q.loginId==="string" && /^[a-f0-9]{32}$/.test(q.loginId)?q.loginId:null;
}

export function useLinkedCodex() {
  return useRouteParams().connect === "codex";
}

export function useLinkedOpenRouter() {
  return useRouteParams().provider === "openrouter";
}

export function useLinkedEnvironment(): string | null {
  return environmentFromQuery(useRouteParams().environment);
}

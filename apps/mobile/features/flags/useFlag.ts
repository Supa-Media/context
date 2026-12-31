/**
 * Whether the signed-in person has a feature flag on (`docs/decisions/app-and-console/feature-flags.md`):
 *
 *   const threads = useFlag("tex.conversation-threads");
 *
 * Every call shares one live query (`functions/featureFlags.ts` `myFlags`; Convex keeps one subscription per query),
 * so a check costs nothing after the first answer, and a change staff make in the console arrives by itself. Before
 * that first answer it is off, as it is for an id not in `packages/shared/src/flags.cjs`: off is the answer for
 * anything unsure. No earlier answer is kept to fill the gap, so a set never outlives the account it was read for.
 */

import { useConvex, useConvexAuth, useQuery, type ConvexReactClient } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { api } from "@context/convex/_generated/api";
import { FLAGS, isFlagId } from "@context/shared/src/flags.cjs";

const UNAUTHENTICATED = { isLoading: false, isAuthenticated: false } as const;
const readConvexAuth = typeof useConvexAuth === "function" ? useConvexAuth : () => UNAUTHENTICATED;

function useAuthWhereConnected(): { isLoading: boolean; isAuthenticated: boolean } {
  try {
    return readConvexAuth();
  } catch {
    // No ConvexProviderWithAuth ancestor (unit test, standalone fixture).
    return UNAUTHENTICATED;
  }
}

/** The person's flags, or none while the first answer is on its way. */
export function useFlags(): readonly string[] {
  return useQuery(api.functions.featureFlags.myFlags, {}) ?? [];
}

export function useFlag(flagId: string): boolean {
  const flags = useFlags();
  return isFlagId(flagId) && flags.includes(flagId);
}

/**
 * `useFlag` for a component that is also drawn where no Convex client is
 * above it (a fixture, a test of a page on its own): off there, and the live
 * answer where there is one. The client keeps one subscription for the same
 * query, so this shares `useFlags`' subscription where both are mounted.
 */
export function useFlagWhereConnected(flagId: string): boolean {
  const client = useConvex() as ConvexReactClient | undefined;
  // A test's stand-in client may have no `watchQuery`: off, as with none.
  const connected = typeof client?.watchQuery === "function";
  const read = (): readonly string[] => {
    if (!connected) return [];
    try {
      return client.watchQuery(api.functions.featureFlags.myFlags, {}).localQueryResult() ?? [];
    } catch {
      // A failed query is off, as `useFlag` is before its first answer.
      return [];
    }
  };
  // Already known on this render: read it now, so a first render does not start off and change a moment later.
  const [flags, setFlags] = useState(read);
  useEffect(() => {
    if (!connected) return;
    const watch = client.watchQuery(api.functions.featureFlags.myFlags, {});
    const hear = () => {
      try {
        setFlags(watch.localQueryResult() ?? []);
      } catch {
        setFlags([]);
      }
    };
    hear();
    return watch.onUpdate(hear);
  }, [client, connected]);
  return isFlagId(flagId) && flags.includes(flagId);
}

/** How long an answer is waited for before the flag counts as off: long enough for a slow start, short enough offline. */
export const FLAG_WAIT_MS = 4_000;

/**
 * `useFlagWhereConnected` for a caller that would do the wrong thing in the moment before the first answer, such as
 * read a page the person is not going to be shown: undefined until it is known, and off after `FLAG_WAIT_MS` without
 * an answer. Known on the first render where the answer is already here.
 */
export function useFlagOnceKnown(flagId: string): boolean | undefined {
  const client = useConvex() as ConvexReactClient | undefined;
  const connected = typeof client?.watchQuery === "function";
  const read = (): readonly string[] | undefined => {
    if (!connected) return [];
    try {
      return client.watchQuery(api.functions.featureFlags.myFlags, {}).localQueryResult();
    } catch {
      return [];
    }
  };
  const [flags, setFlags] = useState(read);
  const late = useRef(false);
  useEffect(() => {
    if (!connected) return;
    const hear = () => setFlags(read() ?? (late.current ? [] : undefined));
    hear();
    const stop = client.watchQuery(api.functions.featureFlags.myFlags, {}).onUpdate(hear);
    // An answer already here is kept as it is, so nothing is drawn again for it.
    const timer = setTimeout(() => {
      late.current = true;
      setFlags((was) => was ?? []);
    }, FLAG_WAIT_MS);
    return () => {
      stop();
      clearTimeout(timer);
    };
    // `read` is made from the client alone.
  }, [client, connected]);
  if (!isFlagId(flagId)) return false;
  return flags?.includes(flagId);
}

/**
 * Like `useFlagWhereConnected`, but honors a flag's code-level `defaultOn: true`
 * while disconnected, on initial render before `myFlags` arrives, and for
 * signed-out visitors (for whom `myFlags` always returns `[]`). Once a
 * signed-in viewer's `myFlags` arrives, the live Convex answer wins so staff
 * can still roll the flag back to `off` in the admin console.
 */
export function useFlagOrDefaultWhereConnected(flagId: string): boolean {
  const client = useConvex() as ConvexReactClient | undefined;
  const auth = useAuthWhereConnected();
  // Read as it is first drawn too: an answer already here is never preceded by the default.
  const [flags, setFlags] = useState<readonly string[] | undefined>(() => {
    try {
      return client?.watchQuery?.(api.functions.featureFlags.myFlags, {}).localQueryResult();
    } catch {
      return undefined;
    }
  });
  useEffect(() => {
    if (typeof client?.watchQuery !== "function") return;
    const watch = client.watchQuery(api.functions.featureFlags.myFlags, {});
    const read = () => {
      try {
        setFlags(watch.localQueryResult());
      } catch {
        setFlags(undefined);
      }
    };
    read();
    return watch.onUpdate(read);
  }, [client]);
  if (!isFlagId(flagId)) return false;
  if (flags !== undefined && auth.isAuthenticated) {
    return flags.includes(flagId);
  }
  const codeDefault = FLAGS[flagId]?.defaultOn === true;
  return codeDefault || (flags?.includes(flagId) ?? false);
}

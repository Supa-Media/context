/**
 * A staff connection's reads and changes of Context's feature flags (`/gateway/flags`,
 * `apps/convex/functions/lib/flagConnections.ts`). The token is forwarded verbatim; the control plane takes the person
 * and the connection from it.
 */

const STATUSES = new Set(["ok", "set", "unchanged", "not_allowed", "guarded", "refused"]);

export function createFeatureFlagMethods({ post }) {
  return {
    /** The list, or one change (`set`: `{ flag, to, why, read, override }`). Null for a caller who may not ask; throws when nothing answered. */
    async featureFlags(accessToken, set = null) {
      const parsed = await post("/gateway/flags", { accessToken, ...(set === null ? {} : { set }) });
      if (parsed?.answer === null) return null;
      if (!STATUSES.has(parsed?.answer?.status)) throw new Error("the control plane did not answer with a flag status");
      return parsed.answer;
    },
  };
}

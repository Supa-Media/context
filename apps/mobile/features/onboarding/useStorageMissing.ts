import { useMemo } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { EMPTY_QUERY_SPEC } from "../console/querySpec";

/**
 * Whether a workspace definitely has no storage at all, as `resume.ts` means it: `null` is "none". A binding in any
 * state, an answer still loading and a failed query are all false, so nobody is moved on a guess.
 */
export function useStorageMissing(workspaceId: string | null): boolean {
  const spec = useMemo<RequestForQueries>(
    () =>
      workspaceId === null
        ? EMPTY_QUERY_SPEC
        : { binding: { query: api.functions.storage.getStorageBinding, args: { workspaceId: workspaceId as Id<"workspaces"> } } },
    [workspaceId],
  );
  return useQueries(spec).binding === null;
}

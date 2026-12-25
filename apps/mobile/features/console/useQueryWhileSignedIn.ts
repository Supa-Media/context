import { useQuery } from "convex/react";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { isNotAuthenticated } from "../share/share";

/**
 * `useQuery` for a list the server gives only to somebody signed in, on a
 * screen that is still up while a session ends.
 *
 * "Sign out everywhere" ends this device's session on the server first, and
 * the live queries are asked again and refused before `useConvexAuth` hears of
 * it. `useQuery` throws that refusal during render, which replaced the whole
 * app with "This screen stopped working" until the sign-out finished
 * (SUPA-438). Here a session that has ended reads as no answer, `undefined`,
 * so the part that needed it draws what it draws while loading.
 *
 * Only that refusal: any other failure is thrown on, so a real fault still
 * reaches the error page and its report.
 *
 * Catching it is safe because `useQuery` throws last, after every hook of its
 * own has run, so the hooks are the same in the same order either way.
 */
export function useQueryWhileSignedIn<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
): FunctionReturnType<Query> | undefined {
  try {
    return useQuery(query, args as FunctionArgs<Query>);
  } catch (refusal) {
    if (isNotAuthenticated(refusal)) return undefined;
    throw refusal;
  }
}

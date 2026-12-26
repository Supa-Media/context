import { useCallback } from "react";
import { useRouter } from "expo-router";
import { useAuthActions } from "@convex-dev/auth/react";
import { forgetSavedCopies } from "../offline/forget";
import { forgetConsoleGrants } from "../agent/forgetConsoleGrants";
import { resetObservabilityUser } from "../observability/client";

/**
 * "Use another account": end this session so somebody else can sign in, then
 * go to `next` — `/` from the phone check, `/login?next=/vault/<token>` from a
 * vault link sent to a different account, so the right person lands back on
 * it.
 *
 * Saved copies of notes and lists always go. Work still waiting to sync stays,
 * filed under the account that made it, and goes when that account is back
 * (`forgetSavedCopies`).
 */
export function useSwitchAccount(): (next: string) => void {
  const router = useRouter();
  // Read only when pressed: a settings card is also drawn where there is no sign-in to leave.
  const auth = useAuthActions();
  return useCallback(
    (next: string) => {
      void (async () => {
        await forgetSavedCopies();
        await auth.signOut();
        // Anything asked for while signing out went with it.
        forgetConsoleGrants();
        resetObservabilityUser();
        router.replace(next);
      })();
    },
    [router, auth],
  );
}

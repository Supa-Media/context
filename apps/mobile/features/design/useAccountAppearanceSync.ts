import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useAccountChoice } from "../access/useAccountChoice";
import { observedUserId, onObservedUserChange } from "../observability/client";
import { startAppearanceSync, syncAppearanceWithAccount, type AccountAppearance, type Appearance } from "./appearance";

/**
 * Keeps the Light / Dark choice following the account while someone is
 * signed in. Mounted once, at the root (`app/_layout.tsx`), so it runs on the
 * homepage and on sign-in screens as well as in the console — the choice is
 * the person's, not one screen's.
 *
 * The account id is the one the Feedback switches sync against
 * (`useAccountTelemetrySync`), so both device copies are about one person.
 */
export function useAccountAppearanceSync(): void {
  const me = useSyncExternalStore(onObservedUserChange, observedUserId, observedUserId);
  const { value: remote, heard, run } = useAccountChoice<AccountAppearance>("appearance", me !== null);
  const save = useCallback(async (appearance: Appearance) => (await run("set_choice", { name: "appearance", value: { appearance } })) as number, [run]);

  useEffect(() => {
    if (me === null) return;
    return startAppearanceSync(me, save);
  }, [me, save]);

  useEffect(() => {
    if (me === null || remote === undefined) return;
    void syncAppearanceWithAccount(remote, me, save);
      // `heard`: a change the account didn't take is sent with its next answer, even one that says the same.
  }, [me, remote, heard, save]);
}

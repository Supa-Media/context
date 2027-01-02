import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useAccountChoice } from "../access/useAccountChoice";
import { observedUserId, onObservedUserChange } from "../observability/client";
import { startAccountSync, syncWithAccount, type AccountPreferences } from "../observability/accountPreferences";
import type { TelemetryPreferences } from "../observability/preferences";

/**
 * Keeps the Feedback switches following the account while someone
 * is signed in. Mounted once, by `FeedbackHost` in the signed-in layout.
 *
 * The account id comes from telemetry's own record of who is signed in, the
 * same id Sentry and PostHog are given, so the switches and the data they
 * govern are about one person.
 */
export function useAccountTelemetrySync(): void {
  const me = useSyncExternalStore(onObservedUserChange, observedUserId, observedUserId);
  const { value: remote, run } = useAccountChoice<AccountPreferences>("telemetry", me !== null);
  const save = useCallback(async (value: TelemetryPreferences) => (await run("set_choice", { name: "telemetry", value })) as number, [run]);

  useEffect(() => {
    if (me === null) return;
    return startAccountSync(me, save);
  }, [me, save]);

  useEffect(() => {
    if (me === null || remote === undefined) return;
    void syncWithAccount(remote, me, save);
  }, [me, remote, save]);
}

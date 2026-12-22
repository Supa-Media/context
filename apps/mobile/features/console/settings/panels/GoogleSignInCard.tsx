import { useState } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsRow } from "../rows/SettingsRow";

export const REMOVE_GOOGLE_FAILED = "Google is still on your account. Try again.";

/**
 * Google under the sign-in methods (step 3): the Google account this account signs in with, and Remove. Shown only
 * while one is attached; `oneSignIn.myGoogle` is null with the one sign-in off, so nothing is drawn then. Remove
 * asks once (UI guide section 7: removing something that exists is Remove, then confirm), and goes through the
 * emailed proof (`emailProofGate.ts`) because `removeGoogle` is guarded by it.
 */
export function GoogleSignInCard() {
  const { isAuthenticated } = useConvexAuth();
  const google = useQuery(api.functions.oneSignIn.myGoogle, isAuthenticated ? {} : "skip");
  const removeGoogle = useMutation(api.functions.oneSignIn.removeGoogle);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (google === undefined || google === null) return null;

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await removeGoogle({});
      setConfirming(false);
    } catch {
      setError(REMOVE_GOOGLE_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SettingsRow
        logo="google"
        title="Google"
        value={google.email}
        control={confirming ? null : <RowButton label="Remove" accessibilityLabel="Remove Google" disabled={busy} onPress={() => setConfirming(true)} testID="sign-in-google-remove" />}
        testID="sign-in-google"
      />
      {confirming ? (
        <RowDetail>
          <RowNote>You'll sign in with your phone or email instead. Signing in with Google adds it back.</RowNote>
          <RowButtons>
            <RowButton confirm label="Remove" accessibilityLabel="Remove Google" disabled={busy} onPress={() => void remove()} testID="sign-in-google-confirm" />
            <RowButton label="Cancel" disabled={busy} onPress={() => setConfirming(false)} testID="sign-in-google-cancel" />
          </RowButtons>
        </RowDetail>
      ) : null}
      {error ? <RowProblem>{error}</RowProblem> : null}
    </>
  );
}

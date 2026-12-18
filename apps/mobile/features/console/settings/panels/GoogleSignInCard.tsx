import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Button } from "../../../design/components/Button";
import { Card, Grow, Row } from "../../../design/components/Card";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles } from "../../../design/theme";
import { GoogleMark } from "../../../auth/gmailFirst/GoogleMark";

export const REMOVE_GOOGLE_FAILED = "Google is still on your account. Try again.";

/**
 * Google under the sign-in methods (step 3): the Google account this account signs in with, and Remove. Shown only
 * while one is attached; `oneSignIn.myGoogle` is null with the one sign-in off, so nothing is drawn then. Remove
 * asks once (UI guide section 7: removing something that exists is Remove, then confirm), and goes through the
 * emailed proof (`emailProofGate.ts`) because `removeGoogle` is guarded by it.
 */
export function GoogleSignInCard() {
  const styles = useThemedStyles(makeStyles);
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
    <View testID="sign-in-google" style={styles.root}>
      <Text variant="eyebrow" style={styles.head}>
        Google
      </Text>
      <Card>
        <Row>
          <GoogleMark size={20} />
          <Grow>
            <Text variant="mono">{google.email}</Text>
          </Grow>
          {confirming ? (
            <View style={styles.actions}>
              <Button label="Cancel" disabled={busy} onPress={() => setConfirming(false)} testID="sign-in-google-cancel" />
              <Button label="Remove Google" disabled={busy} onPress={() => void remove()} testID="sign-in-google-confirm" />
            </View>
          ) : (
            <Button label="Remove" disabled={busy} onPress={() => setConfirming(true)} testID="sign-in-google-remove" />
          )}
        </Row>
      </Card>
      {confirming ? (
        <Text variant="rowSub" style={styles.note}>
          You'll sign in with your phone or email instead. Signing in with Google adds it back.
        </Text>
      ) : null}
      {error ? (
        <Text variant="error" role="alert" style={styles.note}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { marginTop: space.x3 },
    head: { marginBottom: space.x2 },
    actions: { flexDirection: "row", gap: space.x2, flexWrap: "wrap" },
    note: { marginTop: space.x2 },
  });

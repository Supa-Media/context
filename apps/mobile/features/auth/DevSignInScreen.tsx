import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { useAuthActions } from "@convex-dev/auth/react";
import { Button } from "../design/components/Button";
import { CenteredScroll } from "../design/components/CenteredScroll";
import { Text } from "../design/components/Text";
import { space } from "../design/tokens";
import { landAfterSignIn } from "./landing";
import { LANDING_ROUTE } from "./redirect";
import { CODE_FAILED } from "./useEmailSignIn";
import { DEV_PERSONAS, NOT_HERE, requestDevCode, type DevPersona } from "./devSignIn";

/**
 * `/dev-sign-in`: a supa.media developer picks a fictional persona and is
 * signed in as it, on a preview or staging (`devSignIn.ts`). Cloudflare Access
 * has already checked who they are before this page loads.
 */
export function DevSignInScreen() {
  const { signIn } = useAuthActions();
  const router = useRouter();
  const [busy, setBusy] = useState<DevPersona | null>(null);
  const [error, setError] = useState<string | null>(Platform.OS === "web" ? null : NOT_HERE);

  async function choose(persona: DevPersona) {
    setError(null);
    setBusy(persona);
    try {
      const answer = await requestDevCode(persona);
      if ("error" in answer) {
        setError(answer.error);
        return;
      }
      try {
        await signIn("email", { email: answer.email, code: answer.code });
      } catch {
        setError(CODE_FAILED);
        return;
      }
      landAfterSignIn(LANDING_ROUTE, (href) => router.replace(href as never));
    } finally {
      setBusy(null);
    }
  }

  return (
    <CenteredScroll>
      <View style={styles.column}>
        <Text variant="paneTitle">Dev sign-in</Text>
        <Text variant="body">Sign in as one of this deployment's fictional personas. Previews and staging only.</Text>
        {DEV_PERSONAS.map((persona) => (
          <Button
            key={persona}
            label={busy === persona ? `Signing in as ${persona}…` : `Sign in as ${persona}`}
            onPress={() => void choose(persona)}
            disabled={busy !== null || Platform.OS !== "web"}
          />
        ))}
        {error === null ? null : <Text variant="error" accessibilityRole="alert">{error}</Text>}
      </View>
    </CenteredScroll>
  );
}

const styles = StyleSheet.create({
  column: { gap: space.x3, padding: space.x6, maxWidth: 420, width: "100%", alignSelf: "center" },
});

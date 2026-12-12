import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Button } from "../../design/components/Button";
import { FlowPage } from "../../design/components/FlowPage";
import { Text } from "../../design/components/Text";
import { leading, pointerType as t, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { CONSOLE_ROUTE } from "../../auth/redirect";
import { completeGoogleCallbackOnce, joinGoogleCallback } from "./completeGoogleCallback";
import {
  forgetGoogleCompletionSecret,
  googleE2ECompletionSecret,
  parseGoogleCallback,
  peekGoogleCompletionSecret,
} from "./google";
import { GmailDone } from "../../auth/gmailFirst/GmailDone";
import { forgetGmailFirst, readGmailFirst } from "../../auth/gmailFirst/gmailFirst";

export function GoogleCallbackScreen() {
  const styles = useThemedStyles(makeStyles);
  const params = useLocalSearchParams<{
    code?: string | string[];
    state?: string | string[];
    error?: string | string[];
    completionSecret?: string | string[];
  }>();
  const callback = useMemo(
    () => parseGoogleCallback(params),
    [params],
  );
  const router = useRouter();
  const colors = useColors();
  const started = useRef(false);
  const [status, setStatus] = useState<"working" | "done" | "failed">(
    callback.kind === "ready" ? "working" : "failed",
  );
  // Sent by a Gmail-first page: answered in its words once done (`GmailDone`).
  const [gmailFirst] = useState(readGmailFirst);
  useEffect(() => {
    if (status !== "working") forgetGmailFirst();
  }, [status]);

  useEffect(() => {
    if (started.current || callback.kind !== "ready") return;
    started.current = true;
    const { state, code } = callback;
    /*
      A remount of this screen (same URL, same state) joins the completion the
      first mount started instead of failing: the secret is read without being
      removed, and forgotten only once the call has settled. The server spends
      the attempt on its first use, so a second call could only be refused.
    */
    let completion = joinGoogleCallback(state);
    if (completion === null) {
      const completionSecret = peekGoogleCompletionSecret(state) ?? googleE2ECompletionSecret(params);
      if (completionSecret === null) {
        setStatus("failed");
        return;
      }
      completion = completeGoogleCallbackOnce({ state, code, completionSecret });
    }
    void completion
      .then(
        () => setStatus("done"),
        () => setStatus("failed"),
      )
      .finally(() => forgetGoogleCompletionSecret(state));
  }, [callback, params]);

  const headline =
    callback.kind === "cancelled"
      ? "Google was not connected"
      : status === "done"
        ? "Google is connected"
        : status === "working"
          ? "Google is connecting"
          : "Google did not connect";

  const detail =
    callback.kind === "cancelled"
      ? "No account was added. Your context is unchanged."
      : status === "done"
        ? "Google accepted the connection. We are finishing the account setup in the background, then sync status will appear in settings."
        : status === "working"
          ? "The connection is finishing on our side."
          : "This Google connection expired, failed, or was opened in a different browser. Start it again from settings.";

  if (status === "done" && gmailFirst !== null) return <GmailDone mode={gmailFirst} />;

  if (status === "working") {
    return (
      <View style={styles.loading} testID="google-callback-page">
        <ActivityIndicator color={colors.text2} size="small" />
        <Text role="status" style={styles.muted}>
          {detail}
        </Text>
      </View>
    );
  }

  return (
    <FlowPage
      title={headline}
      lede={
        <Text role={status === "done" ? "status" : undefined} style={styles.lede}>
          {detail}
        </Text>
      }
      testID="google-callback-page"
    >
      <Button
        kind="primary"
        size="lg"
        label="Back to console"
        style={{ alignSelf: "stretch" }}
        onPress={() => router.replace(CONSOLE_ROUTE)}
      />
    </FlowPage>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    loading: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
      backgroundColor: colors.ground,
      paddingHorizontal: space.x5,
    },
    muted: { fontSize: t.ui, color: colors.muted, textAlign: "center" },
    lede: {
      marginTop: space.x2,
      fontSize: t.body,
      lineHeight: leading(t.body, 1.55),
      color: colors.text2,
      textAlign: "center",
    },
  });

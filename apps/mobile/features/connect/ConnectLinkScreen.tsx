import { useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Button } from "../design/components/Button";
import { FlowPage } from "../design/components/FlowPage";
import { FormError } from "../design/components/Input";
import { Text } from "../design/components/Text";
import { leading, pointerType as t, space } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { firstParam } from "../invite/invite";
import { loginHref } from "../auth/redirect";
import { useSwitchAccount } from "../auth/useSwitchAccount";
import {
  EXPIRED_LINK_MESSAGE,
  browserCompletionStore,
  connectHref,
  connectLinkCopy,
  failureMessage,
  providerParam,
  rememberCompletionSecret,
} from "./connectFlow";
import { leaveForConsent } from "./leaveForConsent";

/**
 * `/connect/<provider>/<token>`: the link Tex texts when it needs a connector
 * to Slack (or another provider) opened for this person.
 *
 * Owns its own sign-in gate, like `/vault/<token>`, so a signed-out visitor
 * goes to `/login` and comes straight back to the link. Nothing leaves the
 * app until the person presses Continue: that press starts the attempt, keeps
 * its completion secret in this browser, and sends them to the provider.
 */
export function ConnectLinkScreen() {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const params = useLocalSearchParams<{ provider?: string | string[]; token?: string | string[] }>();
  const provider = providerParam(params.provider);
  const token = firstParam(params.token);
  const auth = useConvexAuth();
  const switchAccount = useSwitchAccount();
  const start = useAction(api.functions.connections.startProviderConnect);
  const live = provider !== null && token !== null && auth.isAuthenticated;
  const info = useQuery(api.functions.connections.connectLinkInfo, live ? { token } : "skip");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const pressed = useRef(false);

  // A route that is not a known provider, or has no token, is the expired page: nothing to sign in for.
  if (provider === null || token === null) {
    return <Ending testID="connect-link-expired" />;
  }
  if (auth.isLoading) return <View style={styles.ground} />;
  if (!auth.isAuthenticated) return <Redirect href={loginHref(connectHref(provider, token))} />;
  if (info === undefined) {
    return (
      <View style={styles.loading} testID="connect-link-page">
        <ActivityIndicator color={colors.text2} size="small" />
        <Text style={styles.muted}>Opening your link…</Text>
      </View>
    );
  }
  if (info.state === "expired") return <Ending testID="connect-link-expired" />;
  if (info.state === "not_yours") {
    return (
      <FlowPage
        title="This link is for someone else"
        lede={
          <View testID="connect-link-not-yours">
            <Text style={styles.lede}>Sign in as the person it was sent to, then open it again.</Text>
          </View>
        }
        testID="connect-link-page"
      >
        <Button
          kind="primary"
          size="lg"
          label="Sign in as someone else"
          style={{ alignSelf: "stretch" }}
          onPress={() => switchAccount(loginHref(connectHref(provider, token)))}
          testID="connect-link-switch-account"
        />
      </FlowPage>
    );
  }

  if (info.state !== "ready") return <Ending testID="connect-link-expired" />;

  const copy = connectLinkCopy({
    providerName: info.providerName,
    connectedTeams: info.connectedTeams,
    available: info.available,
  });

  // The ref, not `busy`, is what stops a double press: state has not re-rendered yet on the second one.
  const fail = (message: string) => {
    pressed.current = false;
    setBusy(false);
    setFailure(message);
  };

  const onContinue = async () => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const { authorizeUrl, completionSecret } = await start({ token });
      if (!rememberCompletionSecret(provider, completionSecret, browserCompletionStore())) {
        fail("This browser could not keep the connection secret. Try again.");
        return;
      }
      leaveForConsent(authorizeUrl);
    } catch (error) {
      fail(failureMessage(error));
    }
  };

  return (
    <FlowPage
      title={copy.title}
      lede={
        <View testID="connect-link-ready">
          <Text style={styles.lede}>{copy.line}</Text>
          {copy.already === null ? null : (
            <Text variant="rowSub" style={styles.lede} testID="connect-link-already">
              {copy.already}
            </Text>
          )}
          {copy.unavailableLine === null ? null : (
            <Text style={styles.lede} testID="connect-link-unavailable">
              {copy.unavailableLine}
            </Text>
          )}
        </View>
      }
      testID="connect-link-page"
    >
      {failure === null ? null : <FormError headline={failure} />}
      {copy.button === null ? null : (
        <Button
          kind="primary"
          size="lg"
          label={copy.button}
          style={{ alignSelf: "stretch" }}
          disabled={busy}
          onPress={() => void onContinue()}
          trailing={busy ? <ActivityIndicator color={colors.ink} size="small" /> : null}
          testID="connect-link-continue"
        />
      )}
    </FlowPage>
  );
}

/** The link that cannot be used any more, in one line. */
function Ending({ testID }: { testID: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <FlowPage
      title="Link expired"
      lede={<Text style={styles.lede}>{EXPIRED_LINK_MESSAGE}</Text>}
      testID={testID}
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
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

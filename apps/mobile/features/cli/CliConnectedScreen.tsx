import { StyleSheet } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Button } from "../design/components/Button";
import { FlowPage } from "../design/components/FlowPage";
import { Text } from "../design/components/Text";
import { leading, pointerType as t, space } from "../design/tokens";
import { useThemedStyles, type Colors } from "../design/theme";
import { CONSOLE_ROUTE } from "../auth/redirect";

/**
 * `/connect/cli?result=connected|refused`: where the browser lands after
 * `npx @supa-media/context` signs in.
 *
 * The CLI receives the OAuth code on a loopback port and serves that page
 * itself, so it cannot use these components. When the gateway names the app
 * (`context_app_origin` in its OAuth metadata), the loopback page redirects
 * here instead, carrying only the outcome: the code never leaves the loopback
 * URL. Built from the same parts as the dead-link and connect-callback pages.
 *
 * Anything but an exact `connected` reads as not signed in. The parameter is a
 * link anybody can type, and "you are signed in" on a guess would be a claim
 * this page cannot check.
 */
export type CliResult = "connected" | "refused";

export function cliResult(value: string | string[] | undefined): CliResult {
  const first = Array.isArray(value) ? value[0] : value;
  return first === "connected" ? "connected" : "refused";
}

export function CliConnectedScreen() {
  const params = useLocalSearchParams<{ result?: string | string[] }>();
  const router = useRouter();
  return <CliConnectedBody result={cliResult(params.result)} onLeave={(href) => router.replace(href)} />;
}

export function CliConnectedBody({ result, onLeave }: { result: CliResult; onLeave: (href: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const connected = result === "connected";

  return (
    <FlowPage
      title={connected ? "You are signed in" : "Not signed in"}
      lede={
        <Text variant="heroSub" role="status" style={styles.lede}>
          {connected
            ? "The Context CLI is signed in. Close this tab and go back to your terminal to finish setting up."
            : "The sign-in was refused, so the CLI has no access. Run npx @supa-media/context in your terminal to try again."}
        </Text>
      }
      testID="cli-connected"
    >
      {connected ? (
        <Text variant="foot" style={styles.note}>
          This sign-in appears in Connections, where you can revoke it on its own at any time.
        </Text>
      ) : null}
      <Button
        kind="primary"
        size="lg"
        label="Go to your notes"
        style={{ alignSelf: "stretch" }}
        onPress={() => onLeave(CONSOLE_ROUTE)}
        testID="cli-connected-console"
      />
    </FlowPage>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    lede: {
      marginTop: space.x2,
      fontSize: t.body,
      lineHeight: leading(t.body, 1.55),
      color: colors.text2,
      textAlign: "center",
    },
    note: { textAlign: "center", color: colors.muted },
  });

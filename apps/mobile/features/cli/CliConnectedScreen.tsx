import { useLocalSearchParams, useRouter } from "expo-router";
import { FlowEnd } from "../flow/FlowEnd";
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
  const connected = result === "connected";
  return (
    <FlowEnd
      icon={connected ? "checkCircle" : "info"}
      title={connected ? "You are signed in" : "Not signed in"}
      testID="cli-connected"
      action={{ label: "Go to your notes", onPress: () => onLeave(CONSOLE_ROUTE), testID: "cli-connected-console" }}
    >
      {connected
        ? "Close this tab and go back to your terminal to finish setting up. You can revoke this sign-in in Connections at any time."
        : "The sign-in was refused, so the CLI has no access. Run npx @supa-media/context in your terminal to try again."}
    </FlowEnd>
  );
}

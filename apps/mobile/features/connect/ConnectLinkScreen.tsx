import { useRef, useState } from "react";
import { View } from "react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { SettingsRow } from "../console/settings/rows/SettingsRow";
import { FormError } from "../design/components/Input";
import { useColors } from "../design/theme";
import { FlowButton, FlowGroup, FlowPage } from "../flow/Flow";
import { FlowEnd, FlowWait } from "../flow/FlowEnd";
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
  type ConnectLinkCopy,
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
  if (provider === null || token === null) return <ConnectLinkExpired />;
  if (auth.isLoading) return <View style={{ flex: 1, backgroundColor: colors.noteSheet }} />;
  if (!auth.isAuthenticated) return <Redirect href={loginHref(connectHref(provider, token))} />;
  if (info === undefined) return <FlowWait words="Opening your link…" testID="connect-link-page" />;
  if (info.state === "not_yours") {
    return <ConnectLinkNotYours onSwitchAccount={() => switchAccount(loginHref(connectHref(provider, token)))} />;
  }
  if (info.state !== "ready") return <ConnectLinkExpired />;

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

  return <ConnectLinkBody copy={copy} failure={failure} busy={busy} onContinue={() => void onContinue()} />;
}

/** The ask: what Tex would be able to do, then the one press that leaves for the provider. */
export function ConnectLinkBody({
  copy,
  failure,
  busy,
  onContinue,
}: {
  copy: ConnectLinkCopy;
  failure: string | null;
  busy: boolean;
  onContinue: () => void;
}) {
  if (copy.button === null) {
    return (
      <FlowEnd icon="plugin" title={copy.unavailableLine ?? copy.title} testID="connect-link-unavailable">
        Nothing was connected. You can close this page.
      </FlowEnd>
    );
  }
  return (
    <FlowPage
      title={copy.title}
      testID="connect-link-ready"
      foot={<FlowButton kind="primary" label={copy.button} disabled={busy} onPress={onContinue} testID="connect-link-continue" />}
    >
      <FlowGroup>
        <SettingsRow icon="plugin" title={copy.reads} wrap />
        <SettingsRow icon="shield" title={copy.asks} wrap />
        {copy.already === null ? null : <SettingsRow icon="link" title={copy.already} value="Already connected" wrap testID="connect-link-already" />}
      </FlowGroup>
      {failure === null ? null : <FormError headline={failure} />}
    </FlowPage>
  );
}

/** The link that cannot be used any more. */
export function ConnectLinkExpired() {
  return (
    <FlowEnd icon="link" title="Link expired" testID="connect-link-expired">
      {EXPIRED_LINK_MESSAGE}
    </FlowEnd>
  );
}

export function ConnectLinkNotYours({ onSwitchAccount }: { onSwitchAccount: () => void }) {
  return (
    <FlowEnd
      icon="person"
      title="This link is for someone else"
      testID="connect-link-not-yours"
      action={{ label: "Sign in as someone else", onPress: onSwitchAccount, testID: "connect-link-switch-account" }}
    >
      Sign in as the person it was sent to, then open it again.
    </FlowEnd>
  );
}

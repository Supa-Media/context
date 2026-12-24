import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import { useAction, useConvexAuth } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { SettingsRow } from "../console/settings/rows/SettingsRow";
import { useColors } from "../design/theme";
import { useCopy } from "../design/useCopy";
import { CopiedTick } from "../design/components/CopiedTick";
import { FlowButton, FlowGroup, FlowPage } from "../flow/Flow";
import { FlowEnd, FlowWait } from "../flow/FlowEnd";
import { firstParam } from "../invite/invite";
import { resolveTextsLinkView, type Claim, type TextsLinkView } from "./textsLink";

/**
 * `/texts/<token>`: the page a texted link opens.
 *
 * Owns its own sign-in gate, like `/invite/<token>`, so a signed-out visitor
 * goes to `/login?next=/texts/<token>` and comes straight back here. The code
 * is asked for once per visit; a reload asks again and the new code replaces
 * the old one.
 */
export function TextsLinkScreen() {
  const colors = useColors();
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const token = firstParam(params.token);
  const auth = useConvexAuth();
  const claimInvite = useAction(api.functions.textLinks.claimPhoneLinkInvite);
  const [claim, setClaim] = useState<Claim>({ kind: "idle" });
  const asked = useRef(false);

  useEffect(() => {
    if (asked.current || !auth.isAuthenticated || token === null) return;
    asked.current = true;
    setClaim({ kind: "claiming" });
    claimInvite({ token }).then(
      (shown) => setClaim({ kind: "shown", ...shown }),
      (error: unknown) => setClaim({ kind: "failed", error }),
    );
  }, [auth.isAuthenticated, claimInvite, token]);

  const view = resolveTextsLinkView({ token, auth, claim });
  if (view.kind === "wait") return <View style={{ flex: 1, backgroundColor: colors.noteSheet }} />;
  if (view.kind === "signIn" || view.kind === "setUp") return <Redirect href={view.href} />;

  return <TextsLinkBody view={view} />;
}

/** Every state but the redirects, drawable without a session. */
export function TextsLinkBody({ view }: { view: TextsLinkView }) {
  const { label, copied, copy } = useCopy(view.kind === "ready" ? view.message : "");

  switch (view.kind) {
    case "wait":
    case "signIn":
    case "setUp":
      return null;
    case "loading":
      return <FlowWait words="Getting your code…" testID="texts-link-page" />;
    case "dead":
      return (
        <FlowEnd icon="link" title={view.headline} testID="texts-link-dead">
          {view.detail}
        </FlowEnd>
      );
    case "ready":
      return (
        <FlowPage title="Text this back" testID="texts-link-ready" foot={<FlowButton kind="primary" label={label === "Copy" ? "Copy the code" : label} leading={<CopiedTick on={copied} primary />} onPress={copy} testID="texts-link-copy" />}>
          <FlowGroup>
            <SettingsRow icon="chat" title={view.message} value="Send this to your Context in Messages" strong testID="texts-link-code" />
            <SettingsRow icon="phone" title={`From the phone ending in ${view.phoneEnding}`} value="It only works from that phone, so nobody else can read your notes with it" wrap />
            <SettingsRow icon="clock" title="Works for 10 minutes" />
          </FlowGroup>
        </FlowPage>
      );
  }
}

import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import { useAction, useConvexAuth } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Button } from "../design/components/Button";
import { FlowPage } from "../design/components/FlowPage";
import { Text } from "../design/components/Text";
import { writeClipboard } from "../design/clipboard";
import { fonts, leading, pointerType as t } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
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
  const styles = useThemedStyles(makeStyles);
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
  if (view.kind === "wait") return <View style={styles.ground} />;
  if (view.kind === "signIn" || view.kind === "setUp") return <Redirect href={view.href} />;

  return <TextsLinkBody view={view} />;
}

/** Every state but the redirects, drawable without a session. */
export function TextsLinkBody({ view }: { view: TextsLinkView }) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const [copied, setCopied] = useState(false);
  const message = view.kind === "ready" ? view.message : null;
  const copy = useCallback(async () => {
    if (message !== null) setCopied(await writeClipboard(message));
  }, [message]);

  switch (view.kind) {
    case "wait":
    case "signIn":
    case "setUp":
      return null;
    case "loading":
      return (
        <FlowPage title="Getting your code…" width="narrow">
          <ActivityIndicator color={colors.text2} size="small" />
        </FlowPage>
      );
    case "dead":
      return (
        <FlowPage title={view.headline} lede={view.detail} width="narrow" testID="texts-link-dead" />
      );
    case "ready":
      return (
        <FlowPage
          title="Text this back"
          lede={`Go back to Messages and send this to your Context from the phone ending in ${view.phoneEnding}. It works for 10 minutes.`}
          width="narrow"
          testID="texts-link-ready"
        >
          <Text selectable style={styles.code} testID="texts-link-code">
            {view.message}
          </Text>
          <Button
            label={copied ? "Copied" : "Copy"}
            kind="primary"
            size="lg"
            style={styles.full}
            onPress={() => void copy()}
            testID="texts-link-copy"
          />
          <Text variant="foot" style={styles.foot}>
            The code only works from that phone, so nobody else can use it to read your notes.
          </Text>
        </FlowPage>
      );
  }
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
    // The code is a line to copy, so it is the one monospace on the page: no box, no fill.
    code: {
      alignSelf: "center",
      fontFamily: fonts.mono,
      fontSize: t.title,
      letterSpacing: 2,
      color: colors.text,
      textAlign: "center",
    },
    full: { alignSelf: "stretch" },
    foot: { color: colors.muted, lineHeight: leading(12.5, 1.5), textAlign: "center" },
  });

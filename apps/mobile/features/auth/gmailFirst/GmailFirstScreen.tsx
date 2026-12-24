import { View, useWindowDimensions } from "react-native";
import { Busy } from "../../design/components/Busy";
import { useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Button } from "../../design/components/Button";
import { CenteredScroll } from "../../design/components/CenteredScroll";
import { FormError } from "../../design/components/Input";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useColors, useThemedStyles } from "../../design/theme";
import { useGoogleStart } from "../../console/google/useGoogleStart";
import { GmailAddedList } from "./GmailAddedList";
import { GoogleMark } from "./GoogleMark";
import { GMAIL_SERVICES, googleTip, rememberGmailFirst, type GmailFirstMode } from "./gmailFirst";
import { makeGmailStyles } from "./gmailStyles";

export const GMAIL_FIRST_TITLE = "Connect your personal Gmail";
export const GMAIL_FIRST_WHY =
  "Use the one you check most. It becomes your main email on Context: invitations go to it, and it gets you back in if you lose your phone.";
export const GMAIL_FIRST_TEX = "Tex reads your recent mail to get to know you. You'll keep signing in with your phone.";
export const ADD_GMAIL_TITLE = "Add another Gmail";
export const ADD_GMAIL_WHY = "Connect the Gmail you want to add, like a work or side-project one. Tex reads its recent mail too.";
/** `/add-gmail` for somebody whose main email was typed, with no Gmail yet. */
export const FIRST_GMAIL_TITLE = "Connect your Gmail";
export const FIRST_GMAIL_WHY = "Use the one you check most. Tex reads your recent mail to get to know you.";

/**
 * One button to Google, worded for the Gmail it asks for (board 06, 09):
 *
 *  - `primary`, the one-time gate of an account a phone made: their personal
 *    Gmail, which becomes their main email (`signInEmails.adoptGoogleAddress`),
 *    with "Type an email instead" for anybody who would rather not;
 *  - `another`, `/add-gmail`, the link Tex texts for a work or side-project
 *    Gmail: the main email stays as it is.
 *
 * Google's unverified-app warning is explained under the button, where it
 * happens. Where Google cannot start (no personal workspace yet, or an origin
 * Google does not redirect to) the gate is the typed email instead
 * (`EmailGate`), and this page is never drawn.
 */
export function GmailFirstScreen({
  mode,
  workspaceId,
  mainEmail,
  gmails = [],
  onTypeEmail,
}: {
  mode: GmailFirstMode;
  workspaceId: string;
  mainEmail: string | null;
  /** `another` only: the Gmails already added, listed above the button; none means this is not "another". */
  gmails?: readonly string[];
  onTypeEmail?: () => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeGmailStyles);
  const { width } = useWindowDimensions();
  const google = useGoogleStart(workspaceId);
  const busy = google.state.kind === "starting";
  const hasGmail = gmails.length > 0;
  // Tex stays quiet while Gmails are being added (Tex onboarding, req 6): each press is a signal it reads.
  const step = useMutation(api.functions.texHome.gmailStep);

  const connect = () => {
    if (busy) return;
    void step({ step: "adding" }).catch(() => undefined);
    rememberGmailFirst(mode, gmails);
    google.start(GMAIL_SERVICES);
  };

  return (
    <View style={styles.ground}>
      <CenteredScroll testID="gmail-first">
        <View style={styles.form}>
          <Text variant="mark" style={styles.mark}>
            Context
            <Text variant="mark" style={styles.markSuffix}>
              .lc
            </Text>
          </Text>
          <Text role="heading" aria-level={1} style={styles.pitch}>
            {mode === "primary" ? GMAIL_FIRST_TITLE : hasGmail ? ADD_GMAIL_TITLE : FIRST_GMAIL_TITLE}
          </Text>
          {mode === "primary" ? (
            <>
              <Text style={styles.body}>{GMAIL_FIRST_WHY}</Text>
              <Text style={styles.body}>{GMAIL_FIRST_TEX}</Text>
            </>
          ) : (
            <>
              <Text style={styles.body}>{hasGmail ? ADD_GMAIL_WHY : FIRST_GMAIL_WHY}</Text>
              {mainEmail !== null ? (
                <Text style={styles.body}>
                  Your main email stays <Text style={styles.strong}>{mainEmail}</Text>.
                </Text>
              ) : null}
              <GmailAddedList gmails={gmails} mainEmail={mainEmail} />
            </>
          )}
          <View style={styles.primaryRow}>
            <Button
              label="Connect Gmail"
              variant="accent"
              disabled={busy || google.redirectUri === null}
              onPress={connect}
              leading={busy ? <Busy color={colors.ink} /> : <GoogleMark />}
              testID="gmail-first-connect"
            />
          </View>
          <Text variant="foot" style={styles.foot}>
            {googleTip(width < 700)}
          </Text>
          {google.state.kind === "failed" ? (
            <View style={styles.error}>
              <FormError headline={google.state.headline} next={google.state.message} />
            </View>
          ) : null}
          {onTypeEmail ? (
            <TextLink label="Type an email instead" onPress={onTypeEmail} testID="gmail-first-type-email" style={styles.link} />
          ) : null}
        </View>
      </CenteredScroll>
    </View>
  );
}

/**
 * The one-time email gate (`app/(app)/_layout.tsx`): Gmail first, the typed
 * email a tap away, and only the typed email where Google cannot start.
 */
export function useGmailFirstFacts(): { loading: boolean; workspaceId: string | null; mainEmail: string | null; gmails: string[] } {
  const home = useQuery(api.functions.texHome.mine, {});
  return {
    loading: home === undefined,
    workspaceId: home?.workspaceId ?? null,
    mainEmail: home?.mainEmail ?? null,
    gmails: home?.gmails ?? [],
  };
}

import { useWindowDimensions } from "react-native";
import { Busy } from "../../design/components/Busy";
import { useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { FormError } from "../../design/components/Input";
import { SettingsRow } from "../../console/settings/rows/SettingsRow";
import { useColors } from "../../design/theme";
import { FlowButton, FlowGroup, FlowNote, FlowPage } from "../../flow/Flow";
import { useGoogleStart } from "../../console/google/useGoogleStart";
import { GmailAddedList } from "./GmailAddedList";
import { GoogleMark } from "./GoogleMark";
import { GMAIL_SERVICES, googleTip, rememberGmailFirst, type GmailFirstMode } from "./gmailFirst";

export const GMAIL_FIRST_TITLE = "Connect your personal Gmail";
export const ADD_GMAIL_TITLE = "Add another Gmail";
/** `/add-gmail` for somebody whose main email was typed, with no Gmail yet. */
export const FIRST_GMAIL_TITLE = "Connect your Gmail";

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
    <FlowPage
      title={mode === "primary" ? GMAIL_FIRST_TITLE : hasGmail ? ADD_GMAIL_TITLE : FIRST_GMAIL_TITLE}
      testID="gmail-first"
      foot={
        <>
          {onTypeEmail ? <FlowButton label="Type an email" accessibilityLabel="Type an email instead" onPress={onTypeEmail} testID="gmail-first-type-email" /> : null}
          <FlowButton
            kind="primary"
            label="Connect Gmail"
            disabled={busy || google.redirectUri === null}
            onPress={connect}
            // Two buttons share a phone's width, and Google's mark would cut the words.
            leading={busy ? <Busy color={colors.primaryDisabledLabel} /> : onTypeEmail && width < 700 ? undefined : <GoogleMark />}
            testID="gmail-first-connect"
          />
        </>
      }
    >
      <FlowGroup>
        {mode === "primary" ? (
          <>
            <SettingsRow icon="mail" title="Use the one you check most" value="It becomes your main email, and invitations go to it" wrap />
            <SettingsRow icon="key" title="It gets you back in if you lose your phone" value="You'll keep signing in with your phone" wrap />
            <SettingsRow icon="chat" title="Tex reads your recent mail to get to know you" wrap />
          </>
        ) : (
          <>
            <SettingsRow
              icon="mail"
              title={hasGmail ? "Pick the Gmail you want to add" : "Use the one you check most"}
              value={hasGmail ? "Like a work or side-project one" : null}
              wrap
            />
            <SettingsRow icon="chat" title={hasGmail ? "Tex reads its recent mail too" : "Tex reads your recent mail to get to know you"} wrap />
            {mainEmail !== null && !gmails.includes(mainEmail) ? <SettingsRow icon="person" title={mainEmail} value="Stays your main email" wrap /> : null}
          </>
        )}
      </FlowGroup>
      {mode === "primary" ? null : <GmailAddedList gmails={gmails} mainEmail={mainEmail} />}
      <FlowNote>{googleTip(width < 700)}</FlowNote>
      {google.state.kind === "failed" ? <FormError headline={google.state.headline} next={google.state.message} /> : null}
    </FlowPage>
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

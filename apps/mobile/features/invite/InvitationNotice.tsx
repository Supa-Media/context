import { useState } from "react";
import { Modal, StyleSheet, View } from "react-native";
import { usePathname, useRouter } from "expo-router";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { radii } from "../design/tokens";
import { useThemedStyles, type Colors } from "../design/theme";
import { useMessageSlot } from "../messages/useInAppMessage";
import { inviteHref } from "../auth/redirect";
import { invitationNoticeCopy, invitationToOffer, type WaitingInvitation } from "./invitationOffer";

/**
 * The invitation waiting for somebody who already has a workspace
 * (`invitationOffer.ts` has the rules). "See invitation" opens the
 * invitation's own page, where Join, Decline and Report already are; "Not now"
 * puts it off for this visit. Answered, it leaves `listMyInvitations` and the
 * notice with it, so its answer lives on the invitation row and nowhere else.
 */
export function InvitationNotice({
  invitations,
  ownsWorkspace,
}: {
  invitations: readonly WaitingInvitation[] | undefined;
  ownsWorkspace: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const pathname = usePathname();
  const [putOff, setPutOff] = useState<ReadonlySet<string>>(() => new Set());
  const offer = invitationToOffer({ invitations, ownsWorkspace, pathname, putOff });
  const slot = useMessageSlot({ id: "workspace-invitation", eligible: offer !== null, seen: offer === null ? true : false });

  if (offer === null || !slot.visible) return null;
  const copy = invitationNoticeCopy(offer);
  const later = () => setPutOff((before) => new Set([...before, offer.token]));

  return (
    <Modal transparent animationType="fade" visible onRequestClose={later}>
      <View style={styles.scrim}>
        <View style={styles.card} testID="invitation-notice">
          <Text variant="paneTitle" role="heading" aria-level={2}>
            {copy.title}
          </Text>
          <Text variant="paneSub">{copy.body}</Text>
          <View style={styles.buttons}>
            <Button label="Not now" variant="dialog" onPress={later} testID="invitation-notice-later" />
            <Button
              label="See invitation"
              variant="dialogPrimary"
              onPress={() => {
                later();
                router.push(inviteHref(offer.token));
              }}
              testID="invitation-notice-open"
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    scrim: {
      flex: 1,
      backgroundColor: colors.scrim,
      alignItems: "center",
      justifyContent: "center",
      padding: 24,
    },
    card: {
      width: "100%",
      maxWidth: 440,
      gap: 14,
      paddingVertical: 22,
      paddingHorizontal: 24,
      borderWidth: 1,
      borderColor: colors.lineStrong,
      borderRadius: radii.card,
      backgroundColor: colors.surface2,
      boxShadow: "0 40px 100px -30px rgba(0,0,0,1)",
    },
    buttons: { flexDirection: "row", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" },
  });

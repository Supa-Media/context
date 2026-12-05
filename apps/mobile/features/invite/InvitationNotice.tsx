import { useState } from "react";
import { Dialog, DialogActions } from "../design/components/Dialog";
import { usePathname, useRouter } from "expo-router";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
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
  const router = useRouter();
  const pathname = usePathname();
  const [putOff, setPutOff] = useState<ReadonlySet<string>>(() => new Set());
  const offer = invitationToOffer({ invitations, ownsWorkspace, pathname, putOff });
  const slot = useMessageSlot({ id: "workspace-invitation", eligible: offer !== null, seen: offer === null ? true : false });

  if (offer === null || !slot.visible) return null;
  const copy = invitationNoticeCopy(offer);
  const later = () => setPutOff((before) => new Set([...before, offer.token]));

  return (
    <Dialog title={copy.title} onClose={later} testID="invitation-notice">
      <Text variant="paneSub">{copy.body}</Text>
      <DialogActions>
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
      </DialogActions>
    </Dialog>
  );
}

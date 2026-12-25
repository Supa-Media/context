import { useWindowDimensions } from "react-native";
import { densityFor } from "../app/frame";
import { ROW_FACE } from "../design/components/ListRow";
import { PersonFace } from "../console/faces/PersonFace";
import { atName } from "../console/format";
import { expiryLine } from "../console/members/members";
import { SettingsIcon } from "../console/settings/rows/SettingsIcon";
import { SettingsRow } from "../console/settings/rows/SettingsRow";
import { ReportMenu } from "../report/ReportMenu";
import { INVITATION_FROM, canLine, roleWord, type PendingInvitation } from "./invite";

/** What one invitation offers: who it is from, what you could do there, and how long it stands. */
export function InvitationRows({ invitation, now, reportTestID }: { invitation: PendingInvitation; now: number; reportTestID: string }) {
  const touch = densityFor(useWindowDimensions().width) === "compact";
  const handle = invitation.invitedByHandle ?? null;
  const left = expiryLine(invitation.expiresAt, now);
  return (
    <>
      {/* Every row takes a face's width before its words, so the group reads down one edge. */}
      <SettingsRow
        picture={handle === null ? <SettingsIcon name="person" /> : <PersonFace name={atName(handle)} size={ROW_FACE} />}
        title={handle === null ? INVITATION_FROM : `From ${atName(handle)}`}
        value={handle === null ? atName(invitation.slug) : `Owner of ${atName(invitation.slug)}`}
        control={<ReportMenu target={{ kind: "invitation", token: invitation.token }} person={{ handle, name: null }} touch={touch} testID={reportTestID} />}
      />
      <SettingsRow picture={<SettingsIcon name="pencil" />} title={canLine(invitation.role)} value={roleWord(invitation.role)} />
      {/* Declining is the one thing here nobody can take back, so it is the one consequence said. */}
      <SettingsRow picture={<SettingsIcon name="clock" />} title={`${left.charAt(0).toUpperCase()}${left.slice(1)}`} value="Declining uses up the link" />
    </>
  );
}

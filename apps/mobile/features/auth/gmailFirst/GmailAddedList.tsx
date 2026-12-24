import { SettingsRow } from "../../console/settings/rows/SettingsRow";
import { FlowGroup } from "../../flow/Flow";

/**
 * The Gmails already added, on the Gmail pages (Tex onboarding, req 5: "a list
 * of the emails already added with an Add another button"). The main email is
 * marked, so a person adding a work Gmail sees which one invitations go to.
 * Said in plain words: no pill, no dot (UI guide, sections 2 and 7).
 * Nothing is drawn before the first one.
 */
export function GmailAddedList({ gmails, mainEmail }: { gmails: readonly string[]; mainEmail: string | null }) {
  if (gmails.length === 0) return null;
  return (
    <FlowGroup title="Your Gmails" testID="gmail-added-list">
      {gmails.map((address) => (
        <SettingsRow key={address} icon="mail" title={address} value={address === mainEmail ? "Main email" : null} testID="gmail-added-row" />
      ))}
    </FlowGroup>
  );
}

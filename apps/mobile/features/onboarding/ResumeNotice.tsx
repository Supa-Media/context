import { RowButton, SettingsRow } from "../console/settings/rows/SettingsRow";
import { FlowGroup } from "../flow/Flow";

/**
 * The row above a setup somebody left and has just been brought back to.
 *
 * Says why they are here rather than in the console — without it, signing in
 * and landing on "3 of 3" reads like the account was reset — and offers
 * the way out on the same row. Skipping is a real answer: `onboarding/resume.ts`
 * does not ask again until the next sign-in.
 */
export function ResumeNotice({ slug, onLater }: { slug: string | null; onLater: () => void }) {
  return (
    <FlowGroup>
      <SettingsRow
        icon="person"
        title={slug === null ? "Your username is claimed" : `@${slug} is yours`}
        value="It has nowhere to keep notes yet"
        control={<RowButton label="Later" accessibilityLabel="I'll do this later" onPress={onLater} testID="welcome-resume-later" />}
        testID="welcome-resume"
      />
    </FlowGroup>
  );
}

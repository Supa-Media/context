import type { ReactNode } from "react";
import { FormError } from "../../design/components/Input";
import { FlowButton, FlowField, FlowFoot, FlowGroup } from "../../flow/Flow";
import { nameFeedback, rejectionFeedback, NAME_MAX_LENGTH, NAME_MIN_LENGTH } from "../name";
import type { OnboardingController } from "../useOnboarding";
import { HeardChips } from "./HeardChips";

/**
 * Pick a username: the box, whether it is free, and Continue.
 *
 * **The name is the workspace**, not a label on it, and it is asked for as
 * the one thing on the page. No per-account email address is shown: there is
 * none (Dev, 2026-12-01; see `onboardingScreens.test.ts`).
 *
 * **A refused claim is a state of the field, not a panel below it.** The server
 * re-checks the name inside `createWorkspace`'s transaction and can refuse for
 * any of the reasons the live check can — reserved, malformed, genuinely taken.
 * So the failure goes back under the field with that reason's own sentence, and
 * the `FormError` panel is kept for the failures that are not about the name.
 */
export function NameStep({
  controller,
  heard = <HeardChips />,
}: {
  controller: OnboardingController;
  /** "How did you hear about us?" under Continue; the fixture passes the row with no server behind it. */
  heard?: ReactNode;
}) {
  const { name, setName, nameStatus: status, claiming, claimFailure } = controller;
  const rejection = claimFailure?.nameRejection;
  const feedback =
    rejection === undefined
      ? nameFeedback(status)
      : rejectionFeedback(rejection, status.kind === "empty" ? name : status.normalized);

  return (
    <>
      <FlowGroup>
        <FlowField
          label="Username"
          value={atShown(name)}
          onChangeText={(typed) => setName(withoutAt(typed))}
          placeholder="@yourname"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          maxLength={NAME_MAX_LENGTH + 1}
          editable={!claiming}
          onSubmitEditing={() => {
            if (controller.canClaim) void controller.claim();
          }}
          hint={feedback?.tone === "neutral" ? feedback.message : `${NAME_MIN_LENGTH} to ${NAME_MAX_LENGTH} lowercase letters, numbers and hyphens`}
          error={feedback?.tone === "crit" ? feedback.message : undefined}
          free={rejection === undefined && status.kind === "available"}
          testID="welcome-name"
        />
      </FlowGroup>

      {/* Only the failures that are not about the name itself; a refused name is already under the field. */}
      {claimFailure !== null && rejection === undefined ? <FormError headline={claimFailure.headline} next={claimFailure.next} /> : null}

      <FlowFoot>
        <FlowButton
          kind="primary"
          label={claiming ? "Claiming…" : "Continue"}
          accessibilityLabel={status.kind === "available" ? `Claim @${status.normalized}` : "Continue"}
          disabled={!controller.canClaim}
          onPress={() => void controller.claim()}
          testID="welcome-name-submit"
        />
      </FlowFoot>

      {heard}
    </>
  );
}

/** The box shows the name with its `@`, and hands up the name alone. */
export const atShown = (name: string): string => (name === "" ? "" : `@${name}`);
export const withoutAt = (typed: string): string => typed.replace(/^\s*@+/, "");

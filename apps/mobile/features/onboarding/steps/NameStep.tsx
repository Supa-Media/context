import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../design/components/Button";
import { Busy } from "../../design/components/Busy";
import { FormError, TextField } from "../../design/components/Input";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { space } from "../../design/tokens";
import { useColors, useThemedStyles } from "../../design/theme";
import { OneSignInFrame, makeOneSignInStyles } from "../../auth/oneSignIn/OneSignInFrame";
import { nameFeedback, rejectionFeedback, NAME_MAX_LENGTH, NAME_MIN_LENGTH } from "../name";
import type { OnboardingController } from "../useOnboarding";
import { HeardField } from "./HeardField";

/** Continue pressed with nothing typed. */
export const USERNAME_EMPTY = "Type the username you want.";

/**
 * Pick a username, on the sign-in's own page: the box, what is known about the name under it, how the person heard
 * about us, and Continue (Dev2 approved the pictures on 2026-12-30).
 *
 * **The name is the workspace**, not a label on it. No per-account email address is shown: there is
 * none (Dev, 2026-12-01; see `onboardingScreens.test.ts`).
 *
 * **What is known about the name is a line under the box, never words in it**: a password manager draws its icon at
 * the box's right edge, over anything of ours there.
 *
 * **A refused claim is a state of the field, not a panel below it.** The server
 * re-checks the name inside `createWorkspace`'s transaction and can refuse for
 * any of the reasons the live check can — reserved, malformed, genuinely taken.
 * So the failure goes back under the field with that reason's own sentence, and
 * the `FormError` panel is kept for the failures that are not about the name.
 */
export function NameStep({
  controller,
  heard = <HeardField />,
}: {
  controller: OnboardingController;
  /** "How did you hear about us?" above Continue; the fixture passes the field with no server behind it. */
  heard?: ReactNode;
}) {
  const styles = useThemedStyles(makeOneSignInStyles);
  const colors = useColors();
  const { name, setName, nameStatus: status, claiming, claimFailure } = controller;
  const [pressedEmpty, setPressedEmpty] = useState(false);
  const [pressedEarly, setPressedEarly] = useState(false);
  const rejection = claimFailure?.nameRejection;
  const feedback =
    rejection === undefined
      ? nameFeedback(status)
      : rejectionFeedback(rejection, status.kind === "empty" ? name : status.normalized);
  const error = feedback?.tone === "crit" ? feedback.message : pressedEmpty && status.kind === "empty" ? USERNAME_EMPTY : undefined;

  const submit = () => {
    if (claiming) return;
    if (controller.canClaim) void controller.claim();
    else if (status.kind === "checking") setPressedEarly(true);
    else setPressedEmpty(true);
  };
  // Continue pressed while the name was still being checked: the press counts once the answer is in.
  const { canClaim, claim } = controller;
  useEffect(() => {
    if (!pressedEarly || status.kind === "checking") return;
    setPressedEarly(false);
    if (canClaim) void claim();
  }, [pressedEarly, status.kind, canClaim, claim]);

  return (
    <OneSignInFrame testID="welcome-name-page">
      <Text role="heading" aria-level={1} style={styles.title}>
        Pick a username
      </Text>
      <Text variant="rowSub" style={styles.sub}>
        Your notes live under it. You can change it later.
      </Text>
      <View style={styles.first}>
        <TextField
          label="Username"
          labelHidden
          placeholder="@yourname"
          size="lg"
          value={atShown(name)}
          onChangeText={(typed) => {
            setPressedEmpty(false);
            setPressedEarly(false);
            setName(withoutAt(typed));
          }}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          maxLength={NAME_MAX_LENGTH + 1}
          editable={!claiming}
          onSubmitEditing={submit}
          error={error}
          testID="welcome-name"
        />
        {error !== undefined ? null : (
          <View style={own.under} role="status">
            {feedback?.tone === "ok" ? (
              <StatusWords tone="ok" testID="welcome-name-free">
                {feedback.message}
              </StatusWords>
            ) : (
              <Text variant="rowSub">{feedback?.message ?? `Use ${NAME_MIN_LENGTH} to ${NAME_MAX_LENGTH} lowercase letters, numbers, or hyphens.`}</Text>
            )}
          </View>
        )}
      </View>

      {heard}

      {/* Only the failures that are not about the name itself; a refused name is already under the field. */}
      {claimFailure !== null && rejection === undefined ? (
        <FormError headline={claimFailure.headline} next={claimFailure.next} style={own.failure} />
      ) : null}

      <View style={styles.first}>
        <Button
          kind="primary"
          size="lg"
          label="Continue"
          accessibilityLabel={status.kind === "available" ? `Claim @${status.normalized}` : "Continue"}
          disabled={claiming}
          onPress={submit}
          trailing={claiming ? <Busy color={colors.primaryDisabledLabel} /> : null}
          style={styles.block}
          testID="welcome-name-submit"
        />
      </View>
    </OneSignInFrame>
  );
}

const own = StyleSheet.create({
  under: { marginTop: 6 },
  failure: { marginTop: space.x4 },
});

/** The box shows the name with its `@`, and hands up the name alone. */
export const atShown = (name: string): string => (name === "" ? "" : `@${name}`);
export const withoutAt = (typed: string): string => typed.replace(/^\s*@+/, "");

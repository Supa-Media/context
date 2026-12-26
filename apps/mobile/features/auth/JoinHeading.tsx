import { View } from "react-native";
import { Text } from "../design/components/Text";
import { useThemedStyles } from "../design/theme";
import { makeOneSignInStyles } from "./oneSignIn/OneSignInFrame";
import { EXPIRED_BODY, EXPIRED_TITLE, invitedLine, type JoinVariant } from "./joinInvite";

/**
 * The top of `/join/<token>`, above `/login`'s own email field: who invited
 * you and the pitch, or that the link no longer works. Everything under it is
 * the sign-in screen unchanged (`LoginScreen`).
 */
export function JoinHeading({ variant }: { variant: JoinVariant }) {
  const styles = useThemedStyles(makeOneSignInStyles);

  if (variant.kind === "expired") {
    return (
      <View testID="join-expired">
        <Text role="heading" aria-level={1} style={styles.title}>
          {EXPIRED_TITLE}
        </Text>
        <Text variant="rowSub" style={styles.sub}>
          {EXPIRED_BODY}
        </Text>
      </View>
    );
  }

  return (
    <View testID="join-invite">
      <Text role="heading" aria-level={1} style={styles.title}>
        Notes for your team and your AI tools
      </Text>
      <Text variant="rowSub" style={styles.sub}>
        {invitedLine(variant.inviterHandle)}
      </Text>
    </View>
  );
}

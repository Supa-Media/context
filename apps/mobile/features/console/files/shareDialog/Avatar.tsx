import { View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { useColors, useThemedStyles } from "../../../design/theme";
import { PersonFace } from "../../faces/PersonFace";
import { makeStyles } from "./styles";

/**
 * A person's face in a circle, or a group's mark.
 *
 * The face is the one drawn everywhere else (`PersonFace`: a photo, their
 * workspace icon, or a silhouette), so somebody looks the same in this list
 * as on the note behind it. Initials went everywhere at once (Dev2,
 * 2026-09-28); the name is always printed beside the face here. A group is
 * its people icon, with no tint behind it. Faces are 28, or 20 in a chip (UI
 * guide, 3-components: Face 20 / 24 / 28).
 */
export function Avatar({
  label,
  group = false,
  size = "row",
  compact = false,
}: {
  label: string;
  group?: boolean;
  /** Kept for callers; the owner is named in the row, not tinted here. */
  owner?: boolean;
  size?: "row" | "chip";
  /** Kept for callers; a face is 28 in a row on a phone as on desktop. */
  compact?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const small = size === "chip";
  return (
    <View
      aria-hidden
      style={[
        styles.avatar,
        compact && !small && styles.avatarCompact,
        small && styles.avatarSmall,
        group && styles.avatarGroup,
      ]}
    >
      {group ? <Icon name="people" size={small ? 12 : 14} color={colors.sharedText} /> : <PersonFace name={label} size={small ? 20 : 28} />}
    </View>
  );
}

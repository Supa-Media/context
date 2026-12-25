/** The head of a chat in the phone's tabs: Back, who it is with, and one capsule for what can be done to it. */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { layout, radii, space, touchType } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { CapsuleKey, PhoneCapsule } from "../../phoneShell/PhoneKeys";

export function PhoneChatHead({ back, name, line = "", trouble = "", onInfo, onDone, more = null, status = null }: {
  back: ReactNode;
  name: string;
  /** Under the name: the topic, or what they do. */
  line?: string;
  /** What is wrong with a bot, for a screen reader; its face says it to everyone else. */
  trouble?: string;
  /** Opens who they are; absent for Tex. */
  onInfo?: () => void;
  /** Marks the topic done; absent where it cannot be. */
  onDone?: () => void;
  /** The ••• with the rest, in place of the details, which the name opens. */
  more?: ReactNode;
  status?: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.head}>
      <View style={styles.side}>{back}</View>
      <PressRow accessibilityLabel={[name, line, trouble, onInfo === undefined ? "" : "details"].filter(Boolean).join(", ")} onPress={onInfo ?? (() => {})} disabled={onInfo === undefined} radius={radii.control} style={styles.names} testID="agent-mail-who">
        <Text role="heading" aria-level={1} numberOfLines={1} style={styles.name}>{name}</Text>
        {line === "" ? null : <Text numberOfLines={1} style={styles.line}>{line}</Text>}
      </PressRow>
      <View style={[styles.side, styles.end]}>
        {status}
        {onInfo === undefined && onDone === undefined ? null : (
          <PhoneCapsule>
            {onDone === undefined ? null : <CapsuleKey icon="check" label="Mark done" onPress={onDone} testID="agent-mail-close" />}
            {more !== null ? more : onInfo === undefined ? null : <CapsuleKey icon="info" label={`About ${name}`} onPress={onInfo} testID="agent-mail-info" />}
          </PhoneCapsule>
        )}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: layout.phoneTopBar, paddingHorizontal: space.x3 },
    // Both ends the same, so the name is in the middle of the screen.
    side: { width: layout.minTouchTarget * 2 + space.x2, flexShrink: 0, alignItems: "flex-start" },
    end: { alignItems: "flex-end" },
    names: { flex: 1, minWidth: 0, alignItems: "center", paddingVertical: space.x1 },
    name: { fontSize: touchType.ui, lineHeight: 20, fontWeight: "600", color: colors.text },
    line: { fontSize: touchType.meta, lineHeight: 18, color: colors.muted },
  });

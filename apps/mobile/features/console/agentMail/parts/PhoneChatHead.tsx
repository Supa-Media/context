/** The head of a chat in the phone's tabs: Back, who it is with, and one capsule for what can be done to it. */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { layout, radii, space, touchType } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import type { IconName } from "../../../design/components/icons/names";
import { END_WORDS } from "../data/ends";
import { CapsuleKey, PhoneCapsule } from "../../phoneShell/PhoneKeys";

export function PhoneChatHead({ back, name, line = "", trouble = "", onInfo, onDone, done = END_WORDS.done, more = null, muted = false, status = null }: {
  back: ReactNode;
  name: string;
  /** Under the name: the topic, or what they do. */
  line?: string;
  /** What is wrong with a bot, for a screen reader; its face says it to everyone else. */
  trouble?: string;
  /** Opens who they are; absent for Tex. */
  onInfo?: () => void;
  /** Ends the topic; absent where it is not theirs to end. */
  onDone?: () => void;
  /** What that is called here (`data/ends.ts`). */
  done?: { label: string; icon: IconName };
  /** The ••• with the rest, in place of the details, which the name opens. */
  more?: ReactNode;
  /** It is muted: a quiet bell after its name. */
  muted?: boolean;
  status?: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={styles.head}>
      <View style={styles.side}>{back}</View>
      <PressRow accessibilityLabel={[name, line, trouble, muted ? "Muted" : "", onInfo === undefined ? "" : "details"].filter(Boolean).join(", ")} onPress={onInfo ?? (() => {})} disabled={onInfo === undefined} radius={radii.control} style={styles.names} testID="agent-mail-who">
        <View style={styles.named}>
          <Text role="heading" aria-level={1} numberOfLines={1} style={styles.name}>{name}</Text>
          {muted ? <View testID="agent-mail-head-muted" aria-hidden><Icon name="bellOff" size={16} color={colors.muted} /></View> : null}
        </View>
        {line === "" ? null : <Text numberOfLines={1} style={styles.line}>{line}</Text>}
      </PressRow>
      <View style={[styles.side, styles.end]}>
        {status}
        {onInfo === undefined && onDone === undefined ? null : (
          <PhoneCapsule>
            {onDone === undefined ? null : <CapsuleKey icon={done.icon} label={done.label} onPress={onDone} testID="agent-mail-close" />}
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
    named: { flexDirection: "row", alignItems: "center", gap: space.x1, maxWidth: "100%" },
    name: { flexShrink: 1, fontSize: touchType.ui, lineHeight: 20, fontWeight: "600", color: colors.text },
    line: { fontSize: touchType.meta, lineHeight: 18, color: colors.muted },
  });

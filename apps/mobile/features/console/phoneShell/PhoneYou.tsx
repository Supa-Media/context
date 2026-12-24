import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { floatingGapFor } from "../../app/frame";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { fonts, layout, radii, space, touchType } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { openFeedback } from "../../feedback/request";
import { useCanSendFeedback } from "../../feedback/transport";
import { PersonFace } from "../faces/PersonFace";
import { atName } from "../format";
import { selectedContext, type ConsoleData } from "../types";
import { useWorkspaceIcons } from "../useWorkspaceIcons";
import { WorkspaceMark } from "../WorkspaceMark";
import { PhoneRow, PhoneSection } from "./PhoneRow";

/** You: whose phone this is, the workspaces to move between, Settings, and a way to say something is wrong. */
export function PhoneYou({
  data,
  shared,
  onWorkspace,
  onSettings,
}: {
  data: ConsoleData;
  /** "Shared with me", with how many are new; absent where nothing can be shared. */
  shared?: { unseen: number; onOpen: () => void };
  onWorkspace: (slug: string) => void;
  onSettings: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const iconFor = useWorkspaceIcons();
  const canReport = useCanSendFeedback();
  const current = selectedContext(data);
  const next = <Icon name="chevronRight" size={16} />;
  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={{ paddingTop: insets.top + layout.phoneNoteBarHeight, paddingBottom: floatingGapFor(insets.bottom) + layout.phoneTabBar + space.x6 }}
      testID="phone-you"
    >
      <Text variant="pageTitleTouch" style={styles.title} accessibilityRole="header">
        You
      </Text>
      <View style={styles.me}>
        <PersonFace name={data.viewer.name} size={layout.phoneFace} />
        <Text style={styles.name} numberOfLines={1}>
          {data.viewer.name}
        </Text>
      </View>
      <PhoneSection>Workspaces</PhoneSection>
      <View style={styles.card}>
        {data.contexts.map((context, at) => (
          <View key={context.id} style={at === 0 ? null : styles.next}>
            <PhoneRow
              inset
              mark={<WorkspaceMark label={atName(context.slug)} tone={context.status} icon={iconFor(context)} size={28} />}
              title={context.displayName ?? atName(context.slug)}
              end={context.id === current?.id ? <Icon name="check" size={20} /> : undefined}
              label={`${atName(context.slug)}${context.id === current?.id ? ", open now" : ""}`}
              onPress={() => onWorkspace(context.slug)}
              testID={`phone-workspace-${context.slug}`}
            />
          </View>
        ))}
        {shared === undefined ? null : (
          <View style={styles.next}>
            <PhoneRow inset mark={<View style={styles.mark}><Icon name="people" size={20} /></View>} title="Shared with me" end={shared.unseen === 0 ? undefined : String(shared.unseen)} label={shared.unseen === 0 ? "Shared with me" : `Shared with me, ${shared.unseen} new`} onPress={shared.onOpen} testID="phone-shared" />
          </View>
        )}
      </View>
      <View style={[styles.card, styles.apart]}>
        <PhoneRow inset mark={<View style={styles.mark}><Icon name="gear" size={20} color={colors.accent} /></View>} title="Settings" end={next} onPress={onSettings} testID="phone-settings" />
        {canReport ? (
          <View style={styles.next}>
            <PhoneRow inset mark={<View style={styles.mark}><Icon name="chat" size={20} /></View>} title="Help and feedback" end={next} onPress={() => openFeedback("menu")} testID="phone-help" />
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.noteSheet },
    title: { paddingHorizontal: space.x6, paddingTop: space.x3, paddingBottom: space.x2 },
    me: { flexDirection: "row", alignItems: "center", gap: space.x4, paddingHorizontal: space.x6, paddingVertical: space.x3 },
    name: { flex: 1, fontFamily: fonts.reading, fontSize: touchType.h3, fontWeight: "600", color: colors.text },
    card: { marginHorizontal: space.x4, borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface2, overflow: "hidden" },
    apart: { marginTop: space.x4 },
    next: { borderTopWidth: 1, borderTopColor: colors.line },
    mark: { width: 28, alignItems: "center" },
  });

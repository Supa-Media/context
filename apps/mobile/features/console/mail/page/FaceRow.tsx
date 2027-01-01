/**
 * The face row above Agent Mail's list on Bots and Areas (`facets.ts`): every bot, or every top-level area, the newest
 * first. Bots draw their real faces; an area is words only, no drawn tile. Whoever has mail in the last fifteen minutes
 * reads as status (`StatusWords`), and the picked one is bold, with no ring. A pick narrows the list and opens the
 * combined history; picking it again, or All, clears it. An area picked opens its sub-areas beside it, each a pick of
 * its own.
 */

import type { IconName } from "../../../design/components/icons/names";
import { Icon } from "../../../design/components/Icon";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { StatusWords } from "../../../design/components/StatusWords";
import { radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { OwnerFace } from "../../files/folderPage/Glyphs";
import { ACTIVE_MS, facetAge, openArea, type MailFacet } from "./facets";
import type { FaceOf } from "./useBotFaces";

export function FaceRow({
  view,
  facets,
  picked,
  faceOf,
  onPick,
  now = Date.now(),
}: {
  view: "bots" | "areas";
  facets: readonly MailFacet[];
  picked: string | null;
  faceOf: FaceOf;
  onPick: (key: string | null) => void;
  now?: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const open = view === "areas" ? openArea(facets, picked) : null;
  const all = view === "bots" ? "All bots" : "All areas";
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.scroll} contentContainerStyle={styles.row} testID={`mail-faces-${view}`}>
      <Item label={all} sub={`${facets.length}`} on={picked === null} onPress={() => onPick(null)} testID="mail-face-all" />
      {facets.map((facet) => {
        const live = now - Date.parse(facet.last) < ACTIVE_MS;
        const expanded = open === facet.key && facet.subs.length > 0;
        const item = (
          <Item
            key={facet.key}
            label={facet.label}
            twist={facet.subs.length === 0 ? undefined : expanded ? "chevronDown" : "chevronRight"}
            sub={view === "areas" ? `${facet.count} ${facet.count === 1 ? "chat" : "chats"}` : facetAge(facet.last, now)}
            live={live}
            on={picked === facet.key}
            onPress={() => onPick(picked === facet.key ? null : facet.key)}
            testID={`mail-face-${facet.key}`}
          >
            {view === "bots" ? <OwnerFace face={faceOf(facet.key)} size={FACE} /> : null}
          </Item>
        );
        if (!expanded) return item;
        return (
          <View key={facet.key} style={styles.group} testID={`mail-face-subs-${facet.key}`}>
            {item}
            {facet.subs.map((sub) => (
              <Item
                key={sub.key}
                label={sub.label}
                sub={`${sub.count} ${sub.count === 1 ? "chat" : "chats"}`}
                live={now - Date.parse(sub.last) < ACTIVE_MS}
                on={picked === sub.key}
                onPress={() => onPick(picked === sub.key ? facet.key : sub.key)}
                testID={`mail-face-${sub.key}`}
              />
            ))}
          </View>
        );
      })}
    </ScrollView>
  );
}

function Item({
  label,
  twist,
  sub,
  live = false,
  on,
  onPress,
  testID,
  children,
}: {
  label: string;
  sub: string;
  live?: boolean;
  /** The arrow of an area with areas inside it. */
  twist?: IconName;
  on: boolean;
  onPress: () => void;
  testID: string;
  children?: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      aria-pressed={on}
      accessibilityLabel={`${label}, ${sub}`}
      style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.item, (hovered || on) && styles.itemOn]}
      testID={testID}
    >
      {children}
      <View style={styles.name}>
        <Text variant="treeMeta" numberOfLines={1} style={[styles.label, on && styles.labelOn]}>
          {label}
        </Text>
        {twist === undefined ? null : <Icon name={twist} size={12} />}
      </View>
      {live ? (
        <StatusWords tone="ok" testID={`${testID}-live`}>
          {sub}
        </StatusWords>
      ) : (
        <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
          {sub}
        </Text>
      )}
    </Pressable>
  );
}

const FACE = 40;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    scroll: { flexGrow: 0, flexShrink: 0 },
    row: { paddingHorizontal: space.x3, paddingVertical: space.x2, gap: 2, alignItems: "flex-end" },
    group: { flexDirection: "row", gap: 2, backgroundColor: colors.surface2, borderRadius: radii.card, alignItems: "flex-end" },
    item: { width: 68, alignItems: "center", gap: 2, paddingVertical: space.x1, borderRadius: radii.card },
    itemOn: { backgroundColor: colors.surface3 },
    name: { flexDirection: "row", alignItems: "center", gap: 2, maxWidth: 64 },
    label: { flexShrink: 1, color: colors.text, fontWeight: "600" },
    labelOn: { fontWeight: "700" },
    muted: { color: colors.muted, maxWidth: 64 },
  });

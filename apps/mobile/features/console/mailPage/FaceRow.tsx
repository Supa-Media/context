/**
 * The face row above Agent Mail's list on Bots and Areas (`facets.ts`): every bot, or every top-level area, the newest
 * first, a green dot on whoever has mail in the last fifteen minutes. A pick narrows the list and opens the combined
 * history; picking it again, or All, clears it. An area picked opens its sub-areas beside it, each a pick of its own.
 */

import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { OwnerFace } from "../files/folderPage/Glyphs";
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
      <Item label={all} sub={`${facets.length}`} on={picked === null} onPress={() => onPick(null)} testID="mail-face-all">
        <View style={[styles.allFace, view === "areas" && styles.square]}>
          <Text variant="treeMeta" style={styles.allWord}>
            All
          </Text>
        </View>
      </Item>
      {facets.map((facet) => {
        const live = now - Date.parse(facet.last) < ACTIVE_MS;
        const expanded = open === facet.key && facet.subs.length > 0;
        const item = (
          <Item
            key={facet.key}
            label={`${facet.label}${facet.subs.length > 0 ? (expanded ? " ▾" : " ▸") : ""}`}
            sub={view === "areas" ? `${facet.count} ${facet.count === 1 ? "chat" : "chats"}` : facetAge(facet.last, now)}
            live={live}
            on={picked === facet.key}
            onPress={() => onPick(picked === facet.key ? null : facet.key)}
            testID={`mail-face-${facet.key}`}
          >
            {view === "bots" ? <OwnerFace face={faceOf(facet.key)} size={FACE} /> : <AreaFace label={facet.label} size={FACE} />}
            {live ? <View style={styles.liveDot} testID={`mail-face-live-${facet.key}`} /> : null}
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
              >
                <AreaFace label={sub.label.split(" / ").pop() ?? sub.label} size={SUB_FACE} />
              </Item>
            ))}
          </View>
        );
      })}
    </ScrollView>
  );
}

function Item({
  label,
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
  on: boolean;
  onPress: () => void;
  testID: string;
  children: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      aria-pressed={on}
      accessibilityLabel={`${label.replace(/ [▸▾]$/, "")}, ${sub}`}
      style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.item, (hovered || on) && styles.itemOn]}
      testID={testID}
    >
      <View style={[styles.ring, on && styles.ringOn]}>{children}</View>
      <Text variant="treeMeta" numberOfLines={1} style={styles.label}>
        {label}
      </Text>
      <Text variant="treeMeta" numberOfLines={1} style={live ? styles.live : styles.muted}>
        {sub}
      </Text>
    </Pressable>
  );
}

/** An area's face: a rounded tile with its initials, in the palette's accent so it reads as a place, not a bot. */
function AreaFace({ label, size }: { label: string; size: number }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const initials = label
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((word) => word !== "")
    .map((word) => word[0]!.toUpperCase())
    .join("")
    .slice(0, 2);
  return (
    <View style={[styles.areaFace, { width: size, height: size, backgroundColor: colors.accentDim }]} aria-hidden>
      <Text variant="treeMeta" style={[styles.areaWord, { color: colors.accentText, fontSize: size * 0.36 }]}>
        {initials}
      </Text>
    </View>
  );
}

const FACE = 40;
const SUB_FACE = 32;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    scroll: { flexGrow: 0, flexShrink: 0 },
    row: { paddingHorizontal: space.x3, paddingVertical: space.x2, gap: 2, alignItems: "flex-end" },
    group: { flexDirection: "row", gap: 2, backgroundColor: colors.surface2, borderRadius: radii.card, alignItems: "flex-end" },
    item: { width: 68, alignItems: "center", gap: 2, paddingVertical: space.x1, borderRadius: radii.card },
    itemOn: { backgroundColor: colors.surface3 },
    ring: { padding: 2, borderRadius: radii.card, borderWidth: 2, borderColor: "transparent" },
    ringOn: { borderColor: colors.accent },
    label: { color: colors.text, fontWeight: "600", maxWidth: 64 },
    muted: { color: colors.muted, maxWidth: 64 },
    live: { color: colors.ok, fontWeight: "600" },
    liveDot: { position: "absolute", right: 1, bottom: 1, width: 11, height: 11, borderRadius: radii.sm, backgroundColor: colors.ok, borderWidth: 2, borderColor: colors.ground },
    allFace: { width: FACE, height: FACE, borderRadius: FACE / 2, backgroundColor: colors.text, alignItems: "center", justifyContent: "center" },
    square: { borderRadius: radii.card },
    allWord: { color: colors.ground, fontWeight: "700" },
    areaFace: { borderRadius: radii.card, alignItems: "center", justifyContent: "center" },
    areaWord: { fontWeight: "700" },
  });

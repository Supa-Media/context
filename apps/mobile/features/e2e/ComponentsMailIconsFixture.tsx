/**
 * `screen=components-mail-icons`: the four mail drawings (`mocks/mailGlyphs.tsx`) in three pens, at 16, 20 and 28,
 * against today's generic `Icon name="mail"`. A design review page: nothing here reaches the app's screens, and the pen
 * to adopt is the one chosen by looking at this page. Built from the real `Text` variants, `Icon` and tokens only.
 */

import { ScrollView, StyleSheet, View } from "react-native";
import { Icon } from "../design/components/Icon";
import { Text } from "../design/components/Text";
import { space } from "../design/tokens";
import { useColors } from "../design/theme";
import { MailGlyph, type MailGlyphKind, type MailGlyphPen } from "./mocks/mailGlyphs";

const META = "Urkel · Dec 4, 2026 · real components, fixture build";
const SIZES = [16, 20, 28] as const;

const PENS: readonly { pen: MailGlyphPen; label: string }[] = [
  { pen: 1, label: "Pen 1 · list weight" },
  { pen: 2, label: "Pen 2 · fine (recommended)" },
  { pen: 3, label: "Pen 3 · brush grain" },
];

const KINDS: readonly { kind: MailGlyphKind; word: string }[] = [
  { kind: "mail", word: "Mail" },
  { kind: "send", word: "Send" },
  { kind: "waiting", word: "Waiting" },
  { kind: "answered", word: "Answered" },
];

export function ComponentsMailIconsFixture() {
  const colors = useColors();
  return (
    <ScrollView style={[styles.page, { backgroundColor: colors.ground }]} contentContainerStyle={styles.content} testID="fixture-components-mail-icons">
      <View style={styles.head}>
        <Text variant="paneTitle">Mail icons: three pens</Text>
        <Text variant="meta">{META}</Text>
      </View>

      {PENS.map(({ pen, label }) => (
        <View key={pen} style={styles.block} testID={`mail-icons-pen-${pen}`}>
          <Text variant="eyebrow">{label}</Text>
          <View style={styles.groups}>
            {KINDS.map(({ kind, word }) => (
              <View key={kind} style={styles.group}>
                {SIZES.map((size) => (
                  <View key={size} style={styles.cell}>
                    <MailGlyph kind={kind} size={size} ink={colors.text} pen={pen} />
                    <Text variant="treeMeta">{`${word} ${size}`}</Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </View>
      ))}

      <View style={styles.block} testID="mail-icons-today">
        <Text variant="eyebrow">Today: generic envelope</Text>
        <View style={styles.group}>
          {SIZES.map((size) => (
            <View key={size} style={styles.cell}>
              <Icon name="mail" size={size} color={colors.text} />
              <Text variant="treeMeta">{`Icon mail ${size}`}</Text>
            </View>
          ))}
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: space.x6, gap: space.x7 },
  head: { gap: space.x1 },
  block: { gap: space.x3 },
  groups: { flexDirection: "row", flexWrap: "wrap", gap: space.x6 },
  group: { flexDirection: "row", alignItems: "flex-end", gap: space.x4 },
  cell: { alignItems: "center", gap: space.x1 },
});

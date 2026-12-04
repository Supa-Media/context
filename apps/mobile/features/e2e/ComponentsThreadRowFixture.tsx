/**
 * `screen=components-thread-row`: one mail thread row drawn three ways, on the same five threads, for a design review.
 *
 * - **A · Face leads**: the owner's face, the title, the existing `ThreadState` (dot and "from · state"), the age.
 * - **B · State pill**: a smaller face, the title, "from · age" under it, and the state as a `Pill` at the right.
 * - **C · Drawn status**: a hand-drawn status glyph (`mocks/mailGlyphs.tsx`, pen 2) carries the state, no dot.
 *
 * Unread is the same in every option: the title is the `rowTitle` variant (600 weight) and there is no dot. One green
 * means answered, and nothing else. Nothing here reaches a gateway; the threads are fixed.
 */

import { ScrollView, StyleSheet, View } from "react-native";
import { Card } from "../design/components/Card";
import { Pill, type PillTone } from "../design/components/Pill";
import { Text, type TextVariant } from "../design/components/Text";
import { space } from "../design/tokens";
import { useColors } from "../design/theme";
import { OwnerFace, type Face } from "../console/files/folderPage/Glyphs";
import { ThreadState } from "../console/mailPage/ThreadState";
import type { StateWords } from "../console/mailPage/threads";
import { MailGlyph, type MailGlyphKind } from "./mocks/mailGlyphs";

type Option = "face" | "pill" | "drawn";

/** The column's width on a desktop page, and the phone frame's (the phone's own width). */
const COLUMN_WIDTH = 340;
const PHONE_WIDTH = 390;
/** The row's height, as `PanelMail`'s thread rows are. */
const ROW_MIN_HEIGHT = 34;

const META = "Urkel · Dec 4, 2026 · real components, fixture build";

const OPTIONS: readonly { option: Option; label: string }[] = [
  { option: "face", label: "A · Face leads" },
  { option: "pill", label: "B · State pill" },
  { option: "drawn", label: "C · Drawn status (recommended)" },
];

interface Sample {
  id: string;
  title: string;
  from: string;
  face: Face;
  state: StateWords;
  glyph: MailGlyphKind;
  unread: boolean;
  age: string;
}

const WAITING_ON_YOU: StateWords = { words: "Waiting on you", tone: "warn" };
const ANSWERED: StateWords = { words: "Answered", tone: "ok" };
const CLOSED: StateWords = { words: "Closed", tone: "muted" };

const SAMPLES: readonly Sample[] = [
  { id: "tokens", title: "Tokens + lint PR review", from: "Builder", face: { kind: "agent" }, state: WAITING_ON_YOU, glyph: "waiting", unread: true, age: "12m ago" },
  { id: "settings", title: "Settings shell look", from: "Reviewer", face: { kind: "agent" }, state: { words: "Waiting on Avery", tone: "warn" }, glyph: "waiting", unread: false, age: "1h ago" },
  { id: "audit", title: "Audit routine", from: "Avery", face: { kind: "person", name: "Avery" }, state: ANSWERED, glyph: "answered", unread: false, age: "3h ago" },
  { id: "corners", title: "Phone corners", from: "Builder", face: { kind: "agent" }, state: ANSWERED, glyph: "answered", unread: true, age: "yesterday" },
  { id: "signup", title: "Old sign-up thread", from: "Reviewer", face: { kind: "agent" }, state: CLOSED, glyph: "mail", unread: false, age: "Dec 1" },
];

/** A state's pill tone: a wait is a warning, an answer is ok, and anything else is neutral. */
const PILL_TONE: Readonly<Record<StateWords["tone"], PillTone>> = { warn: "warn", ok: "ok", muted: "neutral" };

function RowLead({ option, sample }: { option: Option; sample: Sample }) {
  const colors = useColors();
  if (option === "face") return <OwnerFace face={sample.face} size={20} />;
  if (option === "pill") return <OwnerFace face={sample.face} size={16} />;
  const ink = sample.state.tone === "warn" ? colors.warn : sample.state.tone === "ok" ? colors.ok : colors.muted;
  return <MailGlyph kind={sample.glyph} size={20} ink={ink} pen={2} />;
}

function RowBody({ option, sample }: { option: Option; sample: Sample }) {
  if (option === "face") return <ThreadState state={sample.state} lead={sample.from} />;
  if (option === "pill") return <Text variant="treeMeta">{`${sample.from} · ${sample.age}`}</Text>;
  return <Text variant="treeMeta">{`${sample.from} · ${sample.state.words}`}</Text>;
}

function RowTrailing({ option, sample }: { option: Option; sample: Sample }) {
  if (option === "pill") return <Pill tone={PILL_TONE[sample.state.tone]}>{sample.state.words}</Pill>;
  return <Text variant="treeMeta">{sample.age}</Text>;
}

function ThreadRow({ option, sample }: { option: Option; sample: Sample }) {
  // Unread is the one variant a title can take that is 600 weight; read titles keep the regular `tree` voice.
  const titleVariant: TextVariant = sample.unread ? "rowTitle" : "tree";
  return (
    <View style={styles.row} testID={`thread-row-${option}-${sample.id}`}>
      <RowLead option={option} sample={sample} />
      <View style={styles.text}>
        <Text variant={titleVariant} numberOfLines={1}>{sample.title}</Text>
        <RowBody option={option} sample={sample} />
      </View>
      <RowTrailing option={option} sample={sample} />
    </View>
  );
}

function ThreadList({ option }: { option: Option }) {
  return (
    <View style={styles.list}>
      {SAMPLES.map((sample) => (
        <ThreadRow key={sample.id} option={option} sample={sample} />
      ))}
    </View>
  );
}

export function ComponentsThreadRowFixture() {
  const colors = useColors();
  return (
    <ScrollView style={[styles.page, { backgroundColor: colors.ground }]} contentContainerStyle={styles.content} testID="fixture-components-thread-row">
      <View style={styles.head}>
        <Text variant="paneTitle">Thread row: three options</Text>
        <Text variant="meta">{META}</Text>
      </View>

      <View style={styles.columns}>
        {OPTIONS.map(({ option, label }) => (
          <View key={option} style={styles.column} testID={`thread-row-column-${option}`}>
            <Text variant="eyebrow">{label}</Text>
            <Card>
              <ThreadList option={option} />
            </Card>
          </View>
        ))}
      </View>

      <View style={styles.stack} testID="thread-row-phone">
        <Text variant="eyebrow">C at phone width</Text>
        <View style={styles.phone}>
          <Card>
            <ThreadList option="drawn" />
          </Card>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: space.x6, gap: space.x6 },
  head: { gap: space.x1 },
  columns: { flexDirection: "row", flexWrap: "wrap", gap: space.x6 },
  column: { width: COLUMN_WIDTH, gap: space.x3 },
  stack: { gap: space.x3 },
  phone: { width: PHONE_WIDTH },
  list: { gap: space.x1 },
  row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: ROW_MIN_HEIGHT },
  text: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: space.x1 },
});

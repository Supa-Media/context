/** What is going with a reply, over its words: the quotes added to it, and its pictures and files. Each has a way out. */

import { useEffect, useReducer } from "react";
import { ActivityIndicator, Image, ScrollView, StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { pointerType, radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { FILE_SAY, type Upload } from "../data/attachments";
import type { Quote } from "../data/compose";
import { useMailLook } from "./look";

export function Shelf({ quotes, files, onDropQuote, onDropFile, locked }: { quotes: readonly Quote[]; files: readonly Upload[]; onDropQuote: (id: string) => void; onDropFile: (id: string) => void; locked: boolean }) {
  return (
    <ScrollView style={FIXED.room} contentContainerStyle={FIXED.shelf} role="list" accessibilityLabel="Going with this message" testID="agent-mail-shelf">
      {quotes.map((quote) => (
        <Chip key={quote.id} label={quote.note === "" ? `Quote: ${quote.words}` : `${quote.note}, on: ${quote.words}`} out="Remove this quote" onOut={locked ? null : () => onDropQuote(quote.id)} testID="agent-mail-quote">
          {quote.note === "" ? null : <Line words={quote.note} />}
          <Line words={`“${quote.words.replace(/\s+/g, " ")}”`} quiet={quote.note !== ""} />
        </Chip>
      ))}
      {files.map((file) => (
        <FileChip key={file.id} file={file} onOut={locked ? null : () => onDropFile(file.id)} />
      ))}
    </ScrollView>
  );
}

function FileChip({ file, onOut }: { file: Upload; onOut: (() => void) | null }) {
  const colors = useColors();
  const [, drawn] = useReducer((n: number) => n + 1, 0);
  useEffect(() => file.onChange(drawn), [file]);
  const { state } = file;
  const how = state.is === "sending" ? "Uploading" : state.is === "failed" ? state.problem : null;
  return (
    <Chip label={[file.name, how].filter(Boolean).join(", ")} out={`Remove ${file.name}`} onOut={onOut} testID="agent-mail-attached" lead={file.preview !== null ? <Image source={{ uri: file.preview }} resizeMode="cover" accessibilityIgnoresInvertColors style={FIXED.thumb} /> : <View style={FIXED.mark}><Icon name="file" size={16} color={colors.muted} /></View>}>
      <Line words={file.name} />
      {state.is === "sending" ? (
        <View style={FIXED.how} role="status">
          <ActivityIndicator size="small" color={colors.muted} style={FIXED.spin} />
          <Line words="Uploading" quiet />
        </View>
      ) : state.is === "failed" ? (
        <View style={FIXED.how} role="alert">
          <Line words={state.problem} warn />
          {state.problem === FILE_SAY.picture ? null : <TextLink label="Try again" onPress={file.retry} style={{ fontSize: pointerType.meta }} testID="agent-mail-attached-retry" />}
        </View>
      ) : null}
    </Chip>
  );
}

function Chip({ label, out, onOut, lead = null, testID, children }: { label: string; out: string; onOut: (() => void) | null; lead?: React.ReactNode; testID: string; children: React.ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <View role="listitem" accessibilityLabel={label} style={styles.chip} testID={testID}>
      {lead}
      <View style={FIXED.words}>{children}</View>
      {onOut === null ? null : (
        <Button kind="icon" size={look.compact ? "lg" : "sm"} label={out} onPress={onOut} style={look.compact ? FIXED.outTouch : FIXED.out} icon={({ color }) => <Icon name="close" size={12} color={color} />} testID={`${testID}-out`} />
      )}
    </View>
  );
}

function Line({ words, quiet = false, warn = false }: { words: string; quiet?: boolean; warn?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text numberOfLines={1} style={[styles.line, quiet && styles.quiet, warn && styles.warn]}>
      {words}
    </Text>
  );
}

const FIXED = StyleSheet.create({
  // Three rows and a little of the next, so a full one scrolls and the thread stays in sight.
  room: { flexGrow: 0, maxHeight: 184 },
  shelf: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, paddingTop: space.x2, paddingHorizontal: space.x2 },
  words: { flexShrink: 1, minWidth: 0, justifyContent: "center" },
  how: { flexDirection: "row", alignItems: "center", gap: space.x2 },
  spin: { transform: [{ scale: 0.6 }], width: 12 },
  thumb: { width: 36, height: 36, borderRadius: radii.xs, flexShrink: 0 },
  mark: { width: 24, alignItems: "center", flexShrink: 0 },
  out: { width: 28, height: 28, flexShrink: 0, alignSelf: "center" },
  outTouch: { width: 44, height: 44, flexShrink: 0, alignSelf: "center" },
});
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    chip: { flexDirection: "row", alignItems: "center", gap: space.x2, maxWidth: 260, minHeight: 48, paddingLeft: space.x2, borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface2 },
    line: { fontSize: pointerType.ui, lineHeight: 18, color: colors.text },
    quiet: { fontSize: pointerType.meta, color: colors.muted },
    warn: { fontSize: pointerType.meta, color: colors.warnText, flexShrink: 1 },
  });

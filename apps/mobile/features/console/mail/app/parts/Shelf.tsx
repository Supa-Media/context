/** What is going with a reply, over its words: the quotes added to it, and its pictures and files. Each has a way out. */

import { useContext, useEffect, useLayoutEffect, useReducer } from "react";
import { Image, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Busy } from "../../../../design/components/Busy";
import { useDrawsMark } from "../../../../design/components/LoadingGroup";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { pointerType, radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { FILE_SAY, type Upload } from "../data/attachments";
import type { Quote } from "../data/compose";
import { useMailLook } from "./look";
import { Pictures, PictureShow } from "./PictureShow";

export function Shelf({ quotes, files, onDropQuote, onDropFile, locked }: { quotes: readonly Quote[]; files: readonly Upload[]; onDropQuote: (id: string) => void; onDropFile: (id: string) => void; locked: boolean }) {
  const pictures = files.filter((file) => file.preview !== null).map((file) => ({ key: file.id, name: file.name, load: async () => file.file }));
  return (
    <PictureShow pictures={pictures}>
      {/* Handled: with the keyboard up, the first press on Try again or Remove would only put the keyboard away. */}
      <ScrollView keyboardShouldPersistTaps="handled" style={FIXED.room} contentContainerStyle={FIXED.shelf} role="list" accessibilityLabel="Going with this message" testID="agent-mail-shelf">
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
    </PictureShow>
  );
}

function FileChip({ file, onOut }: { file: Upload; onOut: (() => void) | null }) {
  const [, drawn] = useReducer((n: number) => n + 1, 0);
  useEffect(() => file.onChange(drawn), [file]);
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const { open } = useContext(Pictures);
  const { state } = file;
  const how = state.is === "sending" ? "Uploading" : state.is === "failed" ? state.problem : null;
  return (
    <Chip label={[file.name, how].filter(Boolean).join(", ")} out={`Remove ${file.name}`} onOut={onOut} testID="agent-mail-attached" lead={file.preview !== null ? <Pressable onPress={() => open(file.id)} role="button" accessibilityLabel={`${file.name}, open full size`} aria-haspopup="dialog" hitSlop={space.x1} testID="agent-mail-attached-open"><Image source={{ uri: file.preview }} resizeMode="contain" accessibilityIgnoresInvertColors style={FIXED.thumb} /></Pressable> : <View style={FIXED.mark}><Icon name="file" size={16} /></View>}>
      <Line words={file.name} />
      {state.is === "sending" ? (
        <View style={FIXED.how} role="status">
          <Line words="Uploading" quiet />
          <SendingMark />
        </View>
      ) : state.is === "failed" ? (
        <View role="alert">
          <Line words={state.problem} warn />
          {state.problem === FILE_SAY.picture ? null : (
            <View style={FIXED.how}>
              {/* The quiet link is the one drawn in a box 44 tall; it keeps the link colour here. */}
              <TextLink label="Try again" tone={look.compact ? "quiet" : "accent"} onPress={file.retry} style={styles.retry} testID="agent-mail-attached-retry" />
            </View>
          )}
        </View>
      ) : null}
    </Chip>
  );
}

/**
 * Several files going up at once share one #, as the page's other waits do; each still says "Uploading". Its place is
 * kept on the rest, so a chip never changes width under a finger as the # goes along. An upload gives way to any other
 * wait on the page: those lose their words with the #, and these don't.
 */
function SendingMark() {
  const { draws, onWidth } = useDrawsMark();
  useLayoutEffect(() => onWidth(-1), [onWidth]);
  return <View style={FIXED.sending}>{draws ? <Busy size={12} /> : null}</View>;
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
    // What went wrong is read whole; a name or a quote is held to one line.
    <Text numberOfLines={warn ? undefined : 1} style={[styles.line, quiet && styles.quiet, warn && styles.warn]}>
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
  sending: { width: 12, height: 12 },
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
    warn: { fontSize: pointerType.meta, color: colors.warnText },
    retry: { fontSize: pointerType.meta, color: colors.noteLink },
  });

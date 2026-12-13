import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Button } from "../../design/components/Button";
import { Dialog, DialogActions } from "../../design/components/Dialog";
import { Text } from "../../design/components/Text";
import { fonts, pointerType as t, radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { shown } from "./PluginSettingsPane";
import { pluginWorkNote, type RuntimeView } from "./runtime";

/**
 * The dialog a running plugin asked for, drawn by the console.
 *
 * ## Why this is not `Palette`
 *
 * It looks like one and deliberately so — same overlay, same shape, same
 * keyboard — but `Palette` ranks a fixed `items` array against the query
 * itself, and here **the plugin has already decided what matches and in what
 * order**. Running `rank` over its answer would quietly reorder somebody
 * else's results and drop the ones whose text does not contain the query, which
 * is most of them: Bible Reference answers `Gen 1:1` with the verse, and the
 * verse does not contain the string "Gen 1:1".
 *
 * So the query goes to the plugin and the rows come back in its order. What is
 * shared with `Palette` is the presentation, not the model.
 *
 * ## Nothing the plugin made is on screen
 *
 * The rows are strings. `renderSuggestion` ran in the sandbox, against an
 * element created in the sandbox, and only its `textContent` crossed — so a
 * plugin cannot put markup, an image, a link or a script in front of a reader.
 * That is the same inversion `registerEditorSuggest` uses and the reason both
 * exist at all; `docs/decisions/plugins.md` is the argument.
 *
 * The plugin's **name** is drawn because somebody is being asked to choose
 * something by third-party code, and "who is asking" is the first question that
 * deserves an answer.
 */
export function PluginSuggestDialog({ runtime }: { runtime?: RuntimeView }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  /*
    Optional, because the console renders this before it knows whether there is
    a runtime at all — a viewer who is not the owner has none, and neither does
    the landing page's demo. Absent is "no dialog", which is the same answer as
    no plugin having asked for one.
  */
  const modal = runtime?.modal ?? null;
  const ask = runtime?.actions?.askModalSuggestions;
  const pick = runtime?.actions?.pickModalSuggestion;
  const dismiss = runtime?.actions?.dismissModal;
  /*
    What the reader gets when their pick did nothing.

    Drawn here rather than anywhere else because this is the surface they
    pressed — and it cannot be drawn *inside* the dialog, which is already gone
    by the time the guest knows: it closes its own modal before running
    `onChooseSuggestion`, the order Obsidian keeps. So the dialog goes and this
    takes its place.
  */
  const failure = runtime?.pickFailure ?? null;
  const dismissFailure = runtime?.actions?.dismissPickFailure;

  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<{ text: string }[]>([]);
  const [cursor, setCursor] = useState(0);
  /*
    Which query the rows on screen belong to. Typing outruns the round trip and
    the runtime already drops stale answers, but two queries can still resolve
    in the wrong order — this keeps the later one.
  */
  const asked = useRef(0);

  const key = modal === null ? null : `${modal.pluginId}:${modal.nonce}`;
  /*
    A new dialog starts empty, and this is keyed on the frame as well as the
    plugin: a restarted plugin opening a dialog is a different dialog, and
    carrying the previous one's typing into it would be answering a question
    nobody asked with somebody else's words.
  */
  useEffect(() => {
    setQuery("");
    setRows([]);
    setCursor(0);
  }, [key]);

  useEffect(() => {
    if (modal === null || ask === undefined) return;
    asked.current += 1;
    const mine = asked.current;
    void (async () => {
      const items = await ask(query);
      if (mine !== asked.current) return;
      setRows(items);
      setCursor(0);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, key, query]);

  const choose = useCallback(
    (index: number) => {
      if (rows[index] === undefined) return;
      pick?.(index);
    },
    [pick, rows],
  );

  if (modal === null) {
    if (failure === null) return null;
    return (
      <Dialog
        title="Nothing was inserted"
        onClose={() => dismissFailure?.()}
        testID="plugin-pick-failed"
      >
        <Text variant="treeMeta" style={styles.who}>
          {failure.pluginId}
        </Text>
        {/*
          Context's sentence about one of three cases, never a string the
          plugin wrote — see `pluginWorkNote`. The plugin is named above
          it, so a reader can tell whose refusal this is.
        */}
        <Text variant="rowSub" testID="plugin-pick-failed-note">
          {pluginWorkNote(failure.reason)}
        </Text>
        <DialogActions>
          <Button label="Close" kind="primary" onPress={() => dismissFailure?.()} testID="plugin-pick-failed-close" />
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog
      title={shown(modal.pluginId.replace(/[-_]+/g, " "))}
      onClose={() => dismiss?.()}
      testID="plugin-suggest-dialog"
    >
      {/*
        The dialog stops the card's own press, so a press inside it is not a
        dismiss; rows are plain Pressables, not nested in another one, so every
        row is a single target.
      */}
      <TextInput
        style={styles.input}
        value={query}
        onChangeText={setQuery}
        placeholder={modal.placeholder || "Search"}
        placeholderTextColor={colors.muted}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        testID="plugin-suggest-query"
        onSubmitEditing={() => choose(cursor)}
        // Escape closes, and arrows walk — the same keys `Palette` binds,
        // because a reader should not have to learn a second dialog.
        onKeyPress={(event) => {
          const pressed = (event.nativeEvent as { key?: string }).key;
          if (pressed === "Escape") dismiss?.();
          else if (pressed === "ArrowDown") {
            setCursor((at) => Math.min(rows.length - 1, at + 1));
          } else if (pressed === "ArrowUp") {
            setCursor((at) => Math.max(0, at - 1));
          }
        }}
      />
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
        {rows.length === 0 ? (
          <Text variant="rowSub" style={styles.empty} testID="plugin-suggest-empty">
            No suggestions.
          </Text>
        ) : (
          rows.map((row, index) => (
            <Pressable
              key={`${index}:${row.text}`}
              style={[styles.row, index === cursor && styles.rowActive]}
              onPress={() => choose(index)}
              onHoverIn={() => setCursor(index)}
              accessibilityRole="button"
              testID={`plugin-suggest-row-${index}`}
            >
              <Text variant="rowTitle" numberOfLines={2}>
                {row.text}
              </Text>
            </Pressable>
          ))
        )}
      </ScrollView>
      {modal.instructions.length > 0 ? (
        <View style={styles.foot}>
          {modal.instructions.map((row) => (
            <Text key={`${row.command}:${row.purpose}`} variant="hint" style={styles.hint}>
              {[row.command, row.purpose].filter(Boolean).join(" ")}
            </Text>
          ))}
        </View>
      ) : null}
    </Dialog>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    who: { color: colors.muted },
    input: {
      fontFamily: fonts.body,
      fontSize: t.body,
      color: colors.text,
      paddingHorizontal: space.x2,
      paddingVertical: space.x2,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.control,
    },
    list: { maxHeight: 320 },
    row: { paddingHorizontal: space.x2, paddingVertical: space.x2, borderRadius: radii.control },
    rowActive: { backgroundColor: colors.accentDim },
    empty: { color: colors.muted },
    foot: { gap: 2 },
    hint: { color: colors.muted },
  });

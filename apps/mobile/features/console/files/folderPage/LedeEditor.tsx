/**
 * The words under a project's title: the first paragraph of its front note
 * (`lede.ts`), and — for somebody who may write — editable where it is drawn.
 *
 * It used to be only drawn, so the one sentence saying what a project is for
 * could be changed only by opening the front note and finding it there
 * (reported from a project page: "where does this text come from, and why
 * isn't it editable"). Now pressing it turns it into the app's own field
 * (`TextField`, the box every form uses; Dev, 2026-12-22, of the grey one drawn
 * by hand here: "do we not have components for text boxes?"). Enter or leaving
 * the field saves, Shift+Enter is not a new paragraph (a lede is one), and
 * Escape backs out. The field is filled from the paragraph as written, marks
 * and all, so a link inside it survives an
 * edit to the sentence around it. The save goes through the same road a
 * property does (`setLede`), which merges into anybody typing in the note.
 *
 * A project with no paragraph yet offers "Add a description" to a writer and
 * nothing to a reader. While a save is on its way the new words are drawn,
 * so nothing jumps back before the device's copy catches up.
 */

import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View, type NativeSyntheticEvent, type TextInputKeyPressEventData } from "react-native";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { TextField } from "../../../design/components/Input";
import { Text, useTextStyles } from "../../../design/components/Text";
import { radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { noteLede } from "./lede";
import { isComposing } from "../../../engine/composing";

export interface LedeEditing {
  /** The paragraph as written, for the field; "" when there is none. */
  read(): Promise<string>;
  /** Resolves to null once saved, or the sentence saying why not. */
  save(text: string): Promise<string | null>;
}

export function Lede({
  text,
  editing,
  autoOpen = false,
  onClose,
  prompt = "Add a description",
}: {
  text: string | null;
  editing?: LedeEditing | null;
  /** Open as a field at once: the folder about's Edit button, which has already been pressed. */
  autoOpen?: boolean;
  /** Told when the field closes, saved or not. */
  onClose?: () => void;
  /** What a writer is offered where there are no words yet. */
  prompt?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const textStyles = useTextStyles();
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [hovered, setHovered] = useState(false);
  const [height, setHeight] = useState<number | null>(null);
  const done = useRef(false);

  // The device's copy caught up (or somebody else changed it): draw that.
  useEffect(() => setPending(null), [text]);
  const opening = useRef<(() => void) | null>(null);
  // Opened by a button elsewhere: a field at once, once.
  useEffect(() => {
    if (autoOpen) opening.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = pending ?? text;
  if (editing == null) {
    return shown ? <Words text={shown} /> : null;
  }

  const open = () => {
    done.current = false;
    setProblem(null);
    setDraft(shown ?? "");
    void editing
      .read()
      .then((source) => setDraft((current) => (current === (shown ?? "") ? source : current)))
      .catch(() => {});
  };
  opening.current = open;
  const close = (tell = true) => {
    done.current = true;
    setDraft(null);
    setHeight(null);
    if (tell) onClose?.();
  };
  const commit = () => {
    if (done.current || draft === null) return;
    const next = draft.replace(/\s*\r?\n\s*/g, " ").trim();
    const unchanged = next === (shown ?? "");
    // Told once the words are saved, so a refusal is still here to be read.
    close(unchanged);
    if (unchanged) return;
    setPending(next === "" ? "" : noteLede(next) ?? next);
    void editing.save(next).then((answer) => {
      if (answer !== null) {
        setPending(null);
        setProblem(answer);
      } else onClose?.();
    });
  };
  const keys = (event: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
    if (isComposing(event.nativeEvent)) return;
    const key = event.nativeEvent.key;
    if (key === "Enter") {
      event.preventDefault();
      commit();
    } else if (key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  if (draft !== null) {
    return (
      <TextField
        label="Description"
        // The title above already names it; a screen reader still hears the label.
        labelHidden
        autoFocus
        multiline
        // A browser gives a textarea two lines unless told; a phone's own field starts at one and grows.
        {...(Platform.OS === "web" ? { numberOfLines: 1 } : {})}
        value={draft}
        onChangeText={setDraft}
        onBlur={commit}
        onKeyPress={keys}
        submitBehavior="blurAndSubmit"
        onSubmitEditing={commit}
        onContentSizeChange={(event) => setHeight(event.nativeEvent.contentSize.height)}
        placeholder={prompt}
        containerStyle={styles.field}
        style={[
          { fontSize: textStyles.body.fontSize, lineHeight: textStyles.body.lineHeight },
          // A browser's textarea does not grow by itself, and its measured height leaves out the box's two edges.
          Platform.OS === "web" && height !== null ? { height: height + 2 } : null,
        ]}
        testID="folder-lede-input"
      />
    );
  }

  return (
    <View>
      <Pressable
        onPress={open}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        accessibilityRole="button"
        accessibilityLabel={shown ? `Edit description, ${shown}` : prompt}
        style={[styles.box, hovered && styles.boxHover]}
        testID="folder-lede-edit"
      >
        {shown ? <Words text={shown} /> : <Text variant="body" style={styles.empty}>{prompt}</Text>}
      </Pressable>
      {problem !== null ? (
        <Text variant="treeMeta" style={styles.problem} role="alert" testID="folder-lede-problem">
          {problem}
        </Text>
      ) : null}
    </View>
  );
}

function Words({ text }: { text: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text variant="body" numberOfLines={3} style={styles.words} testID="folder-lede">
      {isolateForDisplay(text)}
    </Text>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    words: { color: colors.text2 },
    box: { marginHorizontal: -6, paddingHorizontal: 6, borderRadius: radii.sm },
    boxHover: { backgroundColor: colors.chipFill },
    empty: { color: colors.chromeMuted },
    field: { marginTop: space.x1 },
    problem: { color: colors.crit, marginTop: 2 },
  });

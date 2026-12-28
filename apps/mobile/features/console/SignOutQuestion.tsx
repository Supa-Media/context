import { useState } from "react";
import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Button } from "../design/components/Button";
import { Dialog, DialogActions, useDialogRoom } from "../design/components/Dialog";
import { Text } from "../design/components/Text";
import type { SignOutQuestionBody } from "../offline/signOutCopy";

/** What "Cancel" and "Sign out and discard" need side by side on a phone, with a little to spare for another font. */
const SIDE_BY_SIDE = 284;
/** The phone card's margins and padding, both sides (`Dialog`). */
const CARD_INSET = 80;
/** The least of the words worth scrolling on their own: one line, and the gap under it. */
const ONE_LINE = 21;
const GAP = 14;

interface Props {
  body: SignOutQuestionBody;
  everywhere: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * "Sign out with work still on this device?"
 *
 * One kind of work is a sentence; more are a list, so each count can be read on
 * its own. The words scroll when the window is short or the text is large, and
 * both answers stay in view. On a phone the answers stack when they don't fit
 * side by side, which "Sign out everywhere and discard" never does, and a label
 * too long for its own line wraps. A window too short for even the title, a line
 * of words and the answers (a page at 400%) scrolls the answers too, so neither
 * is out of reach.
 */
export function SignOutQuestion(props: Props) {
  return (
    <Dialog
      title={props.everywhere ? "Sign out everywhere with work still on this device?" : "Sign out with work still on this device?"}
      onClose={props.onCancel}
      tellRoom
    >
      <Question {...props} />
    </Dialog>
  );
}

function Question({ body, everywhere, onCancel, onConfirm }: Props) {
  const { width, fontScale } = useWindowDimensions();
  const room = useDialogRoom();
  const [answersHeight, setAnswersHeight] = useState<number | null>(null);
  const scale = Math.max(1, fontScale);
  const stacked = everywhere || width - CARD_INSET < SIDE_BY_SIDE * scale;
  const cramped = room !== null && answersHeight !== null && room < ONE_LINE * scale + GAP + answersHeight;
  const answers = (
    <View onLayout={(event) => setAnswersHeight(event.nativeEvent.layout.height)} testID="sign-out-answers">
      <DialogActions stacked={stacked}>
        <Button label="Cancel" variant="dialog" wrap={stacked} onPress={onCancel} />
        <Button
          label={everywhere ? "Sign out everywhere and discard" : "Sign out and discard"}
          variant="dialogPrimary"
          wrap={stacked}
          onPress={onConfirm}
        />
      </DialogActions>
    </View>
  );
  return (
    <>
      <ScrollView style={styles.words} contentContainerStyle={styles.wordsInner} testID="sign-out-losses">
        {body.kind === "sentence" ? (
          <Text variant="paneSub">{body.text}</Text>
        ) : (
          <>
            <View style={styles.list}>
              <Text variant="paneSub">{body.lead}</Text>
              <View role="list" style={styles.list}>
                {body.items.map((item) => (
                  <View key={item} role="listitem" style={styles.item}>
                    <Text variant="paneSub" aria-hidden accessibilityElementsHidden importantForAccessibility="no">
                      {"\u2022"}
                    </Text>
                    <Text variant="paneSub" style={styles.line}>
                      {item}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
            <Text variant="paneSub">{body.close}</Text>
          </>
        )}
        {cramped ? answers : null}
      </ScrollView>
      {cramped ? null : answers}
    </>
  );
}

const styles = StyleSheet.create({
  /** As tall as its words, and shorter when the card has no room for them. */
  words: { flexGrow: 0, flexShrink: 1 },
  wordsInner: { gap: GAP },
  list: { gap: 4 },
  item: { flexDirection: "row", gap: 8 },
  line: { flex: 1 },
});

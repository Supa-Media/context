/** Under the Asks list: what is picked and its close, else the line that says what just happened. */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { UndoLine } from "../../../design/components/UndoLine";
import { space } from "../../../design/tokens";
import { useMailLook } from "./look";
import { Picking } from "./Picking";
import { PICKED, type AskActs } from "./useAskActs";
import { WhyBox } from "./WhyBox";

/** `chat` is the open chat, whose foot has only the line for what was done in it, or null for Needs you. */
export function AskFoot({ acts, chat }: { acts: AskActs; chat: string | null }) {
  const { compact } = useMailLook();
  const [closing, setClosing] = useState(false);
  const count = acts.picked.size;
  // Nothing left picked puts the box away, so the next pick starts at the bar.
  if (count === 0 && closing) setClosing(false);
  if (count === 0 || chat !== null) return acts.said === null || acts.saidIn !== chat ? null : <UndoLine message={acts.said} touch={compact} onUndo={acts.undo ?? undefined} style={styles.said} testID="agent-mail-ask-said" undoTestID="agent-mail-ask-undo" />;
  return (
    <Picking count={count} acts={[{ label: "Mark done", onPress: () => setClosing(true), testID: "agent-mail-picking-close" }]} problem={acts.failed} onClear={acts.clear}>
      {!closing ? undefined : (
        <View style={styles.why}>
          <WhyBox
            words={acts.words(PICKED, "close")}
            onWords={(words) => acts.write(PICKED, "close", words)}
            label={`Why ${count === 1 ? "is it" : `are these ${count}`} done?`}
            hint="Whoever asked reads this."
            action={count === 1 ? "Mark done" : `Mark ${count} done`}
            onClose={async () => {
              acts.closePicked();
              return null;
            }}
            onNotNow={() => setClosing(false)}
          />
        </View>
      )}
    </Picking>
  );
}

/** Under whatever is on screen: topics that were not marked done, and why, until the reader puts it away. */
export function NotDone({ acts }: { acts: AskActs }) {
  const { compact } = useMailLook();
  return acts.notDone.map((words, at) => (
    <UndoLine key={at} message={words} tone="warn" touch={compact} onUndo={at === acts.notDone.length - 1 ? acts.heard : undefined} undoLabel="OK" style={styles.said} testID="agent-mail-not-done" undoTestID="agent-mail-not-done-ok" />
  ));
}

const styles = StyleSheet.create({
  said: { alignSelf: "center", paddingHorizontal: space.x4, paddingVertical: space.x2 },
  why: { gap: space.x3 },
});

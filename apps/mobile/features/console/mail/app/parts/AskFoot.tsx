/** Under the Asks list: what is picked and its close, else the line that says what just happened. */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { UndoLine } from "../../../../design/components/UndoLine";
import { space } from "../../../../design/tokens";
import { END_WORDS, ENDS, type Ends } from "../data/ends";
import { keepFocus } from "./keepFocus";
import { useMailLook } from "./look";
import { Picking } from "./Picking";
import { PICKED, type AskActs } from "./useAskActs";
import { WhyBox } from "./WhyBox";

/** `chat` is the open chat, whose foot has only the line for what was done in it, or null for Needs you. */
export function AskFoot({ acts, chat }: { acts: AskActs; chat: string | null }) {
  const { compact } = useMailLook();
  const [closing, setClosing] = useState<"cant" | "done" | null>(null);
  const count = acts.picked.size;
  const many = closing === null ? 0 : (acts.ways[closing] ?? 0);
  // Nothing left for the box to be about puts it away, so the next pick starts at the bar.
  if (many === 0 && closing !== null) setClosing(null);
  if (count === 0 || chat !== null) return acts.said === null || acts.saidIn !== chat ? null : <UndoLine message={acts.said} touch={compact} onUndo={acts.undo ?? undefined} style={styles.said} testID="agent-mail-ask-said" undoTestID="agent-mail-ask-undo" />;
  // Each does what it says to those of the picked ones it can: only whoever asked accepts, and only whoever owes it can't.
  const ways = ENDS.filter((how) => acts.ways[how] !== undefined);
  const label = (how: Ends) => (ways.length === 1 ? END_WORDS[how].label : COUNTED[how](acts.ways[how]!));
  return (
    <Picking count={count} acts={ways.map((how) => ({ label: label(how), onPress: () => (how === "accept" || how === "take_back" ? acts.closePicked(how) : setClosing(how)), testID: keyOf(how) }))} problem={acts.failed} onClear={() => (acts.clear(), keepFocus(...[...acts.picked].map((ask) => `agent-mail-ask-${ask}`)))}>
      {closing === null ? undefined : (
        <View style={styles.why}>
          <WhyBox
            words={acts.words(PICKED, "close")}
            onWords={(words) => acts.write(PICKED, "close", words)}
            label={closing === "cant" ? `Why can’t you do ${many === 1 ? "it" : `these ${many}`}?` : `Why ${many === 1 ? "is it" : `are these ${many}`} done?`}
            hint="Whoever asked reads this."
            action={closing === "cant" ? "Send" : many === 1 ? "Mark done" : `Mark ${many} done`}
            onClose={async () => {
              acts.closePicked(closing);
              return null;
            }}
            onNotNow={() => {
              setClosing(null);
              // The box took the place of the key that opened it, so the keyboard goes back once the key is there again.
              keepFocus(keyOf(closing));
            }}
          />
        </View>
      )}
    </Picking>
  );
}

const keyOf = (how: Ends) => (how === "done" ? "agent-mail-picking-close" : `agent-mail-picking-${how}`);
/** What the picked ones can take, by `testID`, in the bar's order. */
export const PICKED_KEYS = ENDS.map((how) => keyOf(how));

/** Beside a count, where the picked ones can be ended in more than one way. */
const COUNTED: Readonly<Record<Ends, (many: number) => string>> = {
  accept: (many) => `Accept ${many}`,
  take_back: (many) => `Take ${many} back`,
  cant: (many) => `Can’t do ${many}`,
  done: (many) => `Mark ${many} done`,
};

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

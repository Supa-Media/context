/** Under the Asks list: what is picked and its close, else the line that says what just happened. */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { UndoLine } from "../../../design/components/UndoLine";
import { space } from "../../../design/tokens";
import { useMailLook } from "./look";
import { Picking } from "./Picking";
import type { AskActs } from "./useAskActs";
import { WhyBox } from "./WhyBox";

export function AskFoot({ acts }: { acts: AskActs }) {
  const { compact } = useMailLook();
  const [closing, setClosing] = useState(false);
  const [why, setWhy] = useState("");
  const count = acts.picked.size;
  // Nothing left picked puts the box away, so the next pick starts at the bar.
  if (count === 0 && closing) setClosing(false);
  if (count === 0) return acts.said === null ? null : <UndoLine message={acts.said} touch={compact} style={styles.said} testID="agent-mail-ask-said" />;
  const asks = `${count} ask${count === 1 ? "" : "s"}`;
  return (
    <Picking count={count} acts={[{ label: `Close ${asks}`, onPress: () => setClosing(true), testID: "agent-mail-picking-close" }]} onClear={acts.clear}>
      {!closing ? undefined : (
        <View style={styles.why}>
          <WhyBox
            words={why}
            onWords={setWhy}
            label={`Why close ${count === 1 ? "it" : `these ${count}`}?`}
            hint="Whoever asked reads this."
            action={`Close ${asks}`}
            onClose={async () => {
              const problem = await acts.closePicked(why);
              if (problem !== null) return problem;
              setClosing(false);
              setWhy("");
              return null;
            }}
            onNotNow={() => setClosing(false)}
          />
        </View>
      )}
    </Picking>
  );
}

const styles = StyleSheet.create({
  said: { alignSelf: "center", paddingHorizontal: space.x4, paddingVertical: space.x2 },
  why: { gap: space.x3 },
});

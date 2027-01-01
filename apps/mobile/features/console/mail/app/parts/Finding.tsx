/** The middle with nothing to read in it: while the chat an address names is looked up, and when nothing waits. */

import type { ReactNode } from "react";
import { View } from "react-native";
import { EmptyState } from "../../../../design/components/EmptyState";
import { useThemedStyles } from "../../../../design/theme";
import type { Following } from "../data/useMailAddress";
import { makeStyles } from "./appStyles";
import { Loading } from "../../../../design/components/Loading";
import { Bar, DidNotLoad } from "./Bits";

export function Finding({ finding, back, onRetry }: { finding: NonNullable<Following["finding"]>; back: ReactNode; onRetry: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.empty}>
      {back === null ? null : <Bar>{back}</Bar>}
      <View style={[styles.centre, MIDDLE]}>{finding === "looking" ? <Loading words="Opening" place="pane" testID="agent-mail-finding" /> : <DidNotLoad place="pane" what="This chat" retry={onRetry} />}</View>
    </View>
  );
}

const MIDDLE = { alignItems: "center" } as const;

export function AllClear({ back, finding, ways, foot, children }: { back: ReactNode; /** Whether anybody is here is still being read: nothing is said. */ finding: boolean; /** With nobody here yet, who to talk to in place of "All caught up". */ ways: ReactNode; /** What was just done to the last of it. */ foot: ReactNode; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.empty}>
      {back === null ? null : <Bar>{back}</Bar>}
      <View style={styles.centre}>
        {finding ? null : ways ?? <EmptyState icon="checkCircle" headline="All caught up" testID="agent-mail-clear">{children}</EmptyState>}
      </View>
      {foot}
    </View>
  );
}

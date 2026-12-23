/** The middle with nothing to read in it: while the chat an address names is looked up, and when nothing waits. */

import type { ReactNode } from "react";
import { View } from "react-native";
import { EmptyState } from "../../../design/components/EmptyState";
import { useThemedStyles } from "../../../design/theme";
import type { Following } from "../data/useMailAddress";
import { makeStyles } from "./appStyles";
import { Bar, DidNotLoad, Working } from "./Bits";

export function Finding({ finding, back, onRetry }: { finding: NonNullable<Following["finding"]>; back: ReactNode; onRetry: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.empty}>
      {back === null ? null : <Bar>{back}</Bar>}
      <View style={[styles.centre, MIDDLE]}>{finding === "looking" ? <Working words="Opening" testID="agent-mail-finding" /> : <DidNotLoad what="This chat" retry={onRetry} />}</View>
    </View>
  );
}

const MIDDLE = { alignItems: "center" } as const;

export function AllClear({ back, children }: { back: ReactNode; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.empty}>
      {back === null ? null : <Bar>{back}</Bar>}
      <View style={styles.centre}>
        <EmptyState headline="All caught up" testID="agent-mail-clear">{children}</EmptyState>
      </View>
    </View>
  );
}

/** The middle while the chat an address names is looked up, or when it could not be. */

import type { ReactNode } from "react";
import { View } from "react-native";
import { useThemedStyles } from "../../../design/theme";
import type { Following } from "../data/useMailAddress";
import { makeStyles } from "./appStyles";
import { Bar, DidNotLoad, Working } from "./Bits";

export function Finding({ finding, back, onRetry }: { finding: NonNullable<Following["finding"]>; back: ReactNode; onRetry: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.empty}>
      {back === null ? null : <Bar>{back}</Bar>}
      <View style={styles.centre}>{finding === "looking" ? <Working words="Opening" testID="agent-mail-finding" /> : <DidNotLoad what="This chat" retry={onRetry} />}</View>
    </View>
  );
}

/** Tex's own chat, in the middle under a bar with its name. */

import type { ComponentType, ReactNode } from "react";
import { View } from "react-native";
import { Text } from "../../../design/components/Text";
import { useThemedStyles } from "../../../design/theme";
import { makeStyles } from "./appStyles";
import { Bar } from "./Bits";
import { TexFace } from "./Faces";
import { useMailLook } from "./look";

export function TexPane({ Tex, back, status }: { Tex: ComponentType<{ active: boolean }>; back: ReactNode; status: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <View style={styles.middle}>
      <Bar style={styles.middleBar}>
        {back}
        <View style={styles.who}>
          <TexFace size={look.compact ? 32 : 26} />
          <Text role="heading" aria-level={1} style={[styles.name, { fontSize: look.row }]}>Tex</Text>
        </View>
        <View style={styles.grow} />
        {look.compact ? status : null}
      </Bar>
      <View style={styles.tex}><Tex active /></View>
    </View>
  );
}

/** Tex's chat in the middle column, under its own bar. */

import type { ComponentType, ReactNode } from "react";
import { View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles } from "../../../../design/theme";
import type { TexBodyProps } from "../ports";
import { makeStyles } from "./appStyles";
import { Bar } from "./Bits";
import { TexFace } from "./Faces";
import { useMailLook } from "./look";
import { PhoneChatHead } from "./PhoneChatHead";
import { usePhoneShell } from "../../../phoneShell/PhoneShellContext";

export function TexPane({ Tex, onOpen, back, status }: { Tex: ComponentType<TexBodyProps>; onOpen: (href: string) => void; back: ReactNode; status: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const inShell = usePhoneShell() !== null && look.compact;
  return (
    <View style={styles.middle}>
      {inShell ? <PhoneChatHead back={back} name="Tex" status={status} /> : <Bar style={styles.middleBar}>
        {back}
        <View style={styles.who}>
          <TexFace size={look.face} />
          <Text role="heading" aria-level={1} style={[styles.name, { fontSize: look.row }]}>Tex</Text>
        </View>
        <View style={styles.grow} />
        {look.compact ? status : null}
      </Bar>}
      <View style={styles.tex}><Tex active onOpen={onOpen} /></View>
    </View>
  );
}

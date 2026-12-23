/** A bot's or a position's file, open in the middle beside the details it was pressed in. */

import { View } from "react-native";
import { Text } from "../../../design/components/Text";
import { useThemedStyles } from "../../../design/theme";
import type { PageBody } from "../ports";
import { makeStyles } from "./appStyles";
import { Bar, Key } from "./Bits";
import type { OpenFile } from "./Details";
import { useMailLook } from "./look";

const IGNORE = () => {};

/** `back`: what the way back is called on a phone, where the file has the whole screen; null beside the details. */
export function FilePane({ file, Page, back, onFull, onClose }: { file: OpenFile; Page: PageBody; back: string | null; onFull: () => void; onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <View style={styles.middle} testID="agent-mail-file">
      <Bar style={styles.middleBar}>
        {back === null ? null : <Key icon="chevronLeft" label={back} onPress={onClose} />}
        <Text numberOfLines={1} style={[styles.name, styles.asks, { fontSize: look.row }]}>{file.who}</Text>
        <Text style={[styles.muted, { fontSize: look.sub }]}>{file.label}</Text>
        <View style={styles.grow} />
        <Key icon="expand" label="Full page" onPress={onFull} />
        {back === null ? <Key icon="close" label="Close file" onPress={onClose} testID="agent-mail-file-close" /> : null}
      </Bar>
      <View style={styles.grow}>
        <Page key={file.path} page={{ path: file.path, href: "", title: file.label }} onHead={IGNORE} />
      </View>
    </View>
  );
}

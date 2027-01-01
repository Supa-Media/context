/** A bot's or a position's file, open in the middle beside the details it was pressed in. */

import { View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles } from "../../../../design/theme";
import type { PageBody } from "../ports";
import { makeStyles } from "./appStyles";
import { BackKey, Bar, CloseKey, Key } from "./Bits";
import type { OpenFile } from "./BotDetails";
import { useMailLook } from "./look";
import type { PageLink } from "./MailWords";

const IGNORE = () => {};

/** `back`: what the way back is called on a phone, where the file has the whole screen; null beside the details. */
export function FilePane({ file, Page, back, onOpen, onFull, onClose }: { file: OpenFile; Page: PageBody; back: string | null; onOpen: (page: PageLink) => void; onFull: () => void; onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const page = file.page ?? { path: file.path, href: "", title: file.label };
  return (
    <View style={styles.middle} testID="agent-mail-file">
      <Bar style={styles.middleBar}>
        {back === null ? null : <BackKey to={back} onPress={onClose} />}
        <Text numberOfLines={1} style={[styles.name, styles.asks, { fontSize: look.row }]}>{file.page?.title ?? file.who}</Text>
        {file.page === undefined ? <Text style={[styles.muted, { fontSize: look.sub }]}>{file.label}</Text> : null}
        <View style={styles.grow} />
        <Key icon="expand" label="Full page" onPress={onFull} />
        {back === null ? <CloseKey label="Close file" onPress={onClose} testID="agent-mail-file-close" /> : null}
      </Bar>
      <View style={styles.grow}>
        <Page key={`${page.workspace ?? ""}/${page.path}`} page={page} onHead={IGNORE} onOpen={onOpen} />
      </View>
    </View>
  );
}

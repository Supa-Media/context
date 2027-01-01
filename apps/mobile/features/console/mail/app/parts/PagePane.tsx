/** A page a message links to, or one an ask was made on, open in the thread's place in the app's own editor. */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { PageBody, PageHead } from "../ports";
import { BackKey, CloseKey } from "./Bits";
import { useMailLook } from "./look";
import type { PageLink } from "./MailWords";

export function PagePane({ page, Page, accept = null, onBack, back = "the thread", onOpen, onFull, onClose }: { /** A finished project of the reader's to accept: who said so, and what accepts it. */ accept?: { words: string; onAccept: () => void } | null; page: PageLink; Page: PageBody; /** Null where nothing is under it. */ onBack: (() => void) | null; back?: string; onOpen: (page: PageLink) => void; onFull: () => void; onClose: (() => void) | null }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [head, setHead] = useState<PageHead>({});
  const [hint, setHint] = useState(false);
  return (
    <View style={styles.pane} accessibilityLabel={head.title ?? page.title} testID="agent-mail-page">
      <View style={[styles.head, look.compact && styles.headTouch]}>
        {onBack === null ? null : <BackKey to={back} onPress={onBack} testID="agent-mail-page-back" />}
        {/* A page that opens with its own heading is not named twice. */}
        <Text role="heading" aria-level={2} aria-hidden={head.title !== undefined} numberOfLines={1} style={[styles.title, { fontSize: look.title }]}>
          {head.title === undefined ? page.title : ""}
        </Text>
        {head.comment === undefined ? null : <TextLink label="Comment" onPress={() => setHint(!head.comment!())} style={{ fontSize: look.sub }} testID="agent-mail-page-comment" />}
        {head.missing === true ? null : <TextLink label="Full page" onPress={onFull} style={{ fontSize: look.sub }} testID="agent-mail-page-full" />}
        {onClose === null ? null : <CloseKey label="Hide this panel" onPress={onClose} testID="agent-mail-page-hide" />}
      </View>
      {hint ? <Text role="alert" style={[styles.hint, { fontSize: look.sub }]}>Select the words to comment on first.</Text> : null}
      <View style={styles.body}>
        <Page key={`${page.workspace ?? ""}/${page.path}`} page={page} onHead={setHead} onOpen={onOpen} />
      </View>
      {accept === null ? null : (
        <View style={[styles.foot, look.compact && styles.footTouch]}>
          <Text style={[styles.footWords, { fontSize: look.sub }]}>{accept.words}</Text>
          <Button size={look.compact ? "lg" : "sm"} kind="primary" label="Accept" onPress={accept.onAccept} testID="agent-mail-page-accept" />
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pane: { flex: 1, minHeight: 0 },
    head: { flexDirection: "row", alignItems: "center", gap: space.x2, flexShrink: 0, minHeight: 44, paddingLeft: 14, paddingRight: space.x2 },
    headTouch: { paddingLeft: space.x1, gap: space.x3, paddingRight: space.x4 },
    title: { flex: 1, minWidth: 0, color: colors.text, fontWeight: "600" },
    hint: { color: colors.muted, paddingHorizontal: space.x6, paddingBottom: space.x2 },
    body: { flex: 1, minHeight: 0 },
    foot: { flexDirection: "row", alignItems: "center", gap: space.x3, flexShrink: 0, paddingVertical: space.x3, paddingHorizontal: space.x6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    footTouch: { paddingHorizontal: space.x4 },
    footWords: { flex: 1, minWidth: 0, color: colors.text },
  });

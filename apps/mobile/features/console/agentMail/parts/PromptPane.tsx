/** One permission prompt, open where a thread would be: the same card and the same answer as in the Tex chat. */

import { ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { TexApprovalCard } from "../../../tex/chat/TexApprovalCard";
import type { Prompt, PromptsPort } from "../data/prompts";
import { Key } from "./Bits";
import { useMailLook } from "./look";

/** `prompt` is the one waiting, or null once it is not: answered here, answered elsewhere, or run out. */
export function PromptPane({ prompt, last, port, now, onBack, onClose }: { prompt: Prompt | null; last: Prompt; port: PromptsPort; now: number; onBack: (() => void) | null; onClose: (() => void) | null }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const settled = prompt === null ? port.settled(last.id) : null;
  const shown = prompt ?? settled?.prompt ?? last;
  const state = prompt === null ? (settled?.state ?? "gone") : port.busyId === prompt.id ? "busy" : "pending";
  return (
    <View style={styles.pane} accessibilityLabel={shown.title} testID="agent-mail-prompt">
      <View style={[styles.head, look.compact && styles.headTouch]}>
        {onBack === null ? null : <Key icon="chevronLeft" label="Back to Asks" onPress={onBack} testID="agent-mail-prompt-back" />}
        <Text role="heading" aria-level={2} numberOfLines={1} style={[styles.title, { fontSize: look.title }]}>{prompt === null ? shown.asker : `${shown.asker} needs your OK`}</Text>
        {onClose === null ? null : <Key icon="close" label="Hide this panel" onPress={onClose} testID="agent-mail-prompt-hide" />}
      </View>
      <ScrollView style={styles.pane} contentContainerStyle={[styles.body, look.compact && styles.bodyTouch]}>
        {shown.personal ? <Text style={[styles.muted, { fontSize: look.sub }]}>From your personal workspace. Only you can see this.</Text> : null}
        {shown.approval === null ? null : <TexApprovalCard approval={shown.approval} state={state} note={settled?.note ?? null} now={now} onDecide={port.decide} />}
        {prompt === null || port.problem === null ? null : <Text role="alert" style={[styles.problem, { fontSize: look.sub }]}>{port.problem}</Text>}
      </ScrollView>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pane: { flex: 1, minHeight: 0 },
    head: { flexDirection: "row", alignItems: "center", gap: space.x2, flexShrink: 0, minHeight: 48, paddingLeft: space.x6, paddingRight: space.x2 },
    headTouch: { paddingLeft: space.x1, paddingRight: space.x4 },
    title: { flex: 1, minWidth: 0, color: colors.text, fontWeight: "600" },
    body: { width: "100%", maxWidth: 688, paddingHorizontal: space.x6, paddingBottom: space.x6, gap: space.x3 },
    bodyTouch: { paddingHorizontal: space.x4 },
    muted: { color: colors.muted },
    problem: { color: colors.warnText },
  });

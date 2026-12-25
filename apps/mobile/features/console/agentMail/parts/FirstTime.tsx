/** Agent Mail for somebody with nobody in it yet: who they could talk to, and the way to each (board 15). */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icon, type IconName } from "../../../design/components/Icon";
import { PageTitle } from "../../../design/components/PageTitle";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { useFirstTime } from "../data/firstTime";
import type { MailState } from "../data/held";
import type { MailStore } from "../data/store";
import type { MailPorts } from "../ports";
import { TexFace } from "./Faces";
import { useMailLook } from "./look";

/** Nobody is here yet: whether others' mail can be looked at, and who to talk to. */
export interface FirstWays {
  team: boolean;
  /** Null in the list beside the middle that shows it. */
  screen: ReactNode;
}

/** Null once there is somebody, and until that is known. */
export function useFirstWays(store: MailStore, state: MailState, ports: Pick<MailPorts, "offline" | "addBot" | "invite">, prompts: number, onTex: (() => void) | undefined): FirstWays | null {
  const { nobody, team } = useFirstTime(store, state, ports.offline, prompts);
  return nobody ? { team, screen: <FirstTime onTex={onTex} onBot={ports.addBot} onInvite={ports.invite} /> } : null;
}

/** Each is absent where the reader can't do it. */
function FirstTime({ onTex, onBot, onInvite }: { onTex: (() => void) | undefined; onBot: (() => void) | undefined; onInvite: (() => void) | undefined }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <View style={styles.column} testID="agent-mail-first">
      <PageTitle level={2} compact={look.compact}>Who do you want to talk to?</PageTitle>
      <Text style={[styles.words, { fontSize: look.body, lineHeight: look.bodyLine }]}>Message a bot or a teammate the way you would text them. Each conversation keeps its own topics, so nothing gets lost.</Text>
      <View style={styles.ways}>
        {onTex === undefined ? null : <Way mark={<TexFace size={MARK} />} title="Message Tex" sub="Your assistant is already here." onPress={onTex} testID="agent-mail-first-tex" />}
        {onBot === undefined ? null : <Way icon="robot" title="Add a bot" sub="Give it a job and it writes to you here." onPress={onBot} testID="agent-mail-first-bot" />}
        {onInvite === undefined ? null : <Way icon="person" title="Invite a teammate" sub="People and bots share the same chats." onPress={onInvite} testID="agent-mail-first-invite" />}
      </View>
    </View>
  );
}

const MARK = 28;

function Way({ icon, mark, title, sub, onPress, testID }: { icon?: IconName; mark?: ReactNode; title: string; sub: string; onPress: () => void; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  return (
    <PressRow accessibilityLabel={`${title}. ${sub}`} onPress={onPress} radius={radii.popup} style={styles.way} hoverStyle={styles.hover} testID={testID}>
      <View style={styles.mark}>{icon === undefined ? mark : <Icon name={icon} size={20} color={colors.accent} />}</View>
      <View style={styles.said}>
        <Text style={[styles.title, { fontSize: look.row, lineHeight: 20 }]}>{title}</Text>
        <Text style={[styles.sub, { fontSize: look.sub, lineHeight: 20 }]}>{sub}</Text>
      </View>
      <Icon name="chevronRight" size={16} color={colors.accent} />
    </PressRow>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    column: { width: "100%", maxWidth: 440 + 2 * space.x4, paddingHorizontal: space.x4, alignSelf: "center" },
    words: { marginTop: space.x2, color: colors.muted },
    ways: { marginTop: space.x6, gap: space.x3 },
    way: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 70, paddingHorizontal: space.x4, paddingVertical: space.x3, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.popup },
    hover: { backgroundColor: colors.rowSelected },
    mark: { width: MARK, alignItems: "center" },
    said: { flex: 1, minWidth: 0 },
    title: { color: colors.text, fontWeight: "600" },
    sub: { color: colors.muted },
  });

/**
 * Agent Mail's own frame, drawn while the page's code is on its way (SUPA-430): its columns and the bar over each at
 * the places and widths the page will have, and the shared `Loading`, which is quiet for its first second. On a phone
 * the bar of tabs stays under it. Part of the first load, so it reaches nothing the page alone needs.
 *
 * With `app.no-empty-frame` off the slot is left empty, as it was.
 */

import { useContext, useEffect, useState } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { Loading } from "../../design/components/Loading";
import { Text } from "../../design/components/Text";
import { layout } from "../../design/tokens";
import { useThemedStyles } from "../../design/theme";
import { useFlagOnceKnown } from "../../flags/useFlag";
import { NO_EMPTY_FRAME_FLAG } from "../files/workspaceViewsNow";
import type { MailAddress } from "../mailPage/mailAddress";
import { usePhoneMailList, usePhoneShell } from "../phoneShell/PhoneShellContext";
import { PhoneTitle } from "../phoneShell/PhoneRow";
import type { AgentMailPageProps } from "./AgentMailPage";
import { keepNewPress } from "./data/pressedNew";
import { makeStyles } from "./parts/appStyles";
import { BackKey, Bar } from "./parts/Bits";
import { ACROSS_FROM, fitColumns, SPLIT_FROM, useColumns } from "./parts/columns";
import { useMailLook } from "./parts/look";

const WORDS = "Loading your mail";

/** Whether an address opens the page on its first screen, and not on a chat, a page, a list of its own or a search. */
const opensPlain = (address: MailAddress | undefined): boolean =>
  address === undefined || ((address.view === "inbox" || address.view === "team") && address.note === null && address.to === null && address.find === null);

export function MailFrame({ route, onClose }: AgentMailPageProps) {
  const on = useFlagOnceKnown(NO_EMPTY_FRAME_FLAG) === true;
  if (!on) return <View style={{ flex: 1, alignSelf: "stretch" }} testID="lazy-view-placeholder" />;
  // Another workspace is another mailbox: a New press kept for the last one is not for it.
  return <Frame key={route.workspaceId} plain={opensPlain(route.address)} onClose={onClose} />;
}

function Frame({ plain, onClose }: { plain: boolean; onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const insets = useContext(SafeAreaInsetsContext);
  const { columns } = useColumns();
  const [width, setWidth] = useState(ACROSS_FROM + SPLIT_FROM);
  const measure = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
  const inShell = usePhoneShell() !== null && look.compact;
  usePhoneMailList(inShell && plain, keepNewPress);
  useEffect(() => {
    keepNewPress(null);
    // Left before the page came: the press is nobody's. The page takes it first where it did come.
    return () => void setTimeout(() => keepNewPress(null), 0);
  }, []);
  const edges = look.compact ? { paddingTop: insets?.top ?? 0, paddingBottom: insets?.bottom ?? 0 } : null;
  const back = <Bar><BackKey to="notes" onPress={onClose} testID="agent-mail-back" /></Bar>;
  const waiting = <Loading words={WORDS} place="pane" testID="agent-mail-loading" />;

  if (look.compact || width < ACROSS_FROM) {
    return (
      <View onLayout={measure} style={[styles.page, inShell && styles.shellPage, edges]} testID="agent-mail-frame">
        {inShell && plain ? (
          <View style={{ paddingTop: layout.phoneTopBar }}>
            <PhoneTitle>Mail</PhoneTitle>
          </View>
        ) : (
          back
        )}
        {waiting}
      </View>
    );
  }
  const fit = fitColumns(columns, width, width >= SPLIT_FROM);
  return (
    <View onLayout={measure} style={[styles.page, styles.across]} testID="agent-mail-frame">
      <View style={[styles.list, { width: fit.list }]}>{back}</View>
      <View style={[styles.grow, styles.sheet]}>
        <Bar style={styles.middleBar}>{plain ? <Text role="heading" aria-level={1} style={[styles.name, styles.asks, { fontSize: look.row }]}>Needs you</Text> : null}</Bar>
        {waiting}
      </View>
    </View>
  );
}

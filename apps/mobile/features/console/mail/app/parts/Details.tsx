/** Who a chat is with, beside it: a bot's own panel (`BotDetails.tsx`), or the two sides of a chat between others. */

import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { botStateOf, useBotStates } from "../data/botState";
import { seatLine, shownName, shownSides } from "../data/names";
import type { MailParty } from "../data/types";
import type { BotView } from "../ports";
import { BackKey, Bar, CloseKey } from "./Bits";
import { BotDetails, OpenLinks, type OpenFile, type PanelLink } from "./BotDetails";
import { MailFace } from "./Faces";
import { useMailLook } from "./look";
import { Section } from "./Section";
import { LoneMore } from "./usePhoneChat";

export function Details({
  parties,
  bot,
  file,
  onFile,
  onParty,
  onBotPage,
  onNote,
  more = null,
  onClose,
}: {
  parties: readonly MailParty[];
  /** The one bot's settings; undefined while read, null for none. */
  bot: BotView | null | undefined;
  /** The path of the file open now. */
  file: string | null;
  onFile: (file: OpenFile) => void;
  onParty: (party: MailParty) => void;
  onBotPage: (() => void) | null;
  /** Opens the note this mail is kept in; null until it is known. */
  onNote: (() => void) | null;
  /** The chat's own ••• in the phone's tabs. */
  more?: ReactNode;
  onClose: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  useBotStates();
  const one = parties.length === 1 ? parties[0]! : null;
  const links: PanelLink[] = [
    ...(one === null || onBotPage === null ? [] : [{ label: `${shownName(one)}’s full page`, onPress: onBotPage }]),
    ...(onNote === null ? [] : [{ label: "This mail as a note", onPress: onNote }]),
  ];
  return (
    <View style={styles.panel} role="complementary" accessibilityLabel="Details" testID="agent-mail-details">
      <Bar>
        {/* In the phone's tabs, the same way back and place for the ••• as the chat it opened from. */}
        {more === null ? null : <BackKey to="the chat" onPress={onClose} testID="agent-mail-details-close" />}
        <View style={styles.grow} />
        <LoneMore>{more}</LoneMore>
        {more !== null ? null : <CloseKey label="Close details" onPress={onClose} testID="agent-mail-details-close" />}
      </Bar>
      <ScrollView style={styles.grow} contentContainerStyle={styles.body}>
        {one === null ? (
          <>
            <Section head="Between">
            {shownSides(parties).map((party) => (
              <PressRow key={party.id} accessibilityLabel={[shownName(party), seatLine(party)].filter(Boolean).join(", ")} onPress={() => onParty(party)} style={[styles.row, look.compact && styles.rowTouch]} hoverStyle={styles.hover} testID={`agent-mail-side-${party.id}`}>
                <MailFace party={party} size={24} />
                <Text style={[styles.ink, { fontSize: look.compact ? look.row : look.sub }]}>{shownName(party)}</Text>
                <Text numberOfLines={1} style={[styles.muted, styles.value, { fontSize: look.sub }]}>{seatLine(party)}</Text>
              </PressRow>
            ))}
            </Section>
            <OpenLinks links={links} />
          </>
        ) : (
          <BotDetails
            face={<MailFace party={one} size={72} />}
            name={shownName(one)}
            seat={seatOf(one, bot)}
            sign={botStateOf(one)}
            bot={bot}
            file={file}
            onFile={onFile}
            links={links}
          />
        )}
      </ScrollView>
    </View>
  );
}

/** The position under the name: the one the chat names, else the ones its notes say it holds, never the name again. */
export function seatOf(party: MailParty, bot: BotView | null | undefined): string {
  const named = party.seat !== "" ? party.seat : (bot?.seat ?? "");
  return named === "" ? "" : seatLine({ ...party, seat: named });
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { flex: 1, minHeight: 0 },
    grow: { flex: 1 },
    body: { paddingBottom: space.x4 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 36, paddingVertical: 6, paddingHorizontal: space.x5 },
    rowTouch: { minHeight: 48 },
    value: { flex: 1, textAlign: "right" },
    hover: { backgroundColor: colors.rowSelected },
    ink: { color: colors.text },
    muted: { color: colors.muted },
  });

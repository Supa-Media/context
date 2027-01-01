/** The bar over the middle column: who a chat is with, which opens their details, or that this is Asks. */

import { useRef, type ReactNode } from "react";
import { View } from "react-native";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { radii } from "../../../../design/tokens";
import { useColors, useThemedStyles } from "../../../../design/theme";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import { troubleWords, useBotStates } from "../data/botState";
import { chatName, namesOf, seatLine, shownSides } from "../data/names";
import type { MailParty } from "../data/types";
import { makeStyles } from "./appStyles";
import { Bar, Named } from "./Bits";
import { BotLine } from "./BotLine";
import { ChatFace } from "./Faces";
import { useMailLook } from "./look";
import { PhoneChatHead } from "./PhoneChatHead";
import { usePhoneShell } from "../../../phoneShell/PhoneShellContext";

interface BarProps {
  /** The way back to the list, where the page is one column. */
  back: ReactNode;
  status: ReactNode;
}

export function ChatBar({ back, status, parties, title, count = null, info, onInfo, more = null, muted = false }: BarProps & { parties: MailParty[]; title: string | null; /** How many are in a group, the reader counted; null for any other chat. */ count?: number | null; info: boolean; onInfo: () => void; /** Its ••• in the phone's tabs. */ more?: ReactNode; muted?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const { compact } = look;
  const shown = shownSides(parties);
  const seat = count !== null ? `${count} in it` : shown.length > 1 ? "" : seatLine(shown[0]!);
  useBotStates();
  const trouble = troubleWords(parties);
  const words = useRef<View>(null);
  useHoverTitle(words, trouble);
  if (usePhoneShell() !== null && compact) return <PhoneChatHead back={back} name={title ?? namesOf(parties)} line={seat} trouble={trouble ?? ""} onInfo={onInfo} more={more} muted={muted} status={status} />;
  return (
    <Bar style={styles.middleBar}>
      {back}
      <PressRow accessibilityLabel={[title ?? namesOf(parties), trouble, "details"].filter(Boolean).join(", ")} ariaExpanded={info} onPress={onInfo} radius={radii.card} style={[styles.who, compact && styles.whoTouch]} hoverStyle={styles.hover} testID="agent-mail-who">
        <ChatFace parties={parties} size={look.face} ground={colors.noteSheet} plain />
        <View ref={words} style={styles.whoLine}>
          <Named {...chatName(parties, title)} style={[styles.name, { fontSize: look.row }]} />
          {seat === "" ? null : <Text numberOfLines={1} style={[styles.muted, styles.position, { fontSize: look.seat }]}>{seat}</Text>}
          <BotLine parties={parties} size={look.seat} dotted={seat === "" ? "never" : "position"} />
        </View>
      </PressRow>
      <View style={styles.grow} />
      {status}
    </Bar>
  );
}

export function AsksBar({ back, status, children }: BarProps & { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <Bar style={styles.middleBar}>
      {back}
      <Text role="heading" aria-level={1} style={[styles.name, styles.asks, { fontSize: look.row }]}>Needs you</Text>
      <View style={styles.grow} />
      {children}
      {status}
    </Bar>
  );
}

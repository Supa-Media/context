/**
 * What a thread's bot is doing about the last message, at the thread's foot (SUPA-290; Dev, 2026-12-23: "I also want to
 * see that it is working"). One word or the bot's own step beside its face, whose eyes move while it works; a word with a
 * pencil line under it where somebody has to do something. What it says is `data/signs.ts`'s to decide.
 */

import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { SketchBox } from "../../../design/components/sketch/SketchBox";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { shownName } from "../data/names";
import { threadSign, type BotNow } from "../data/signs";
import type { MailParty, MessageRow } from "../data/types";
import { MailFace } from "./Faces";
import { useMailLook } from "./look";

/** Longest a browser's timer can wait. */
const MAX_WAIT_MS = 2 ** 31 - 1;

export function ThreadSign({ thread, closed, talk, me, bots, clock = Date.now }: { thread: string; closed: boolean; /** Oldest first. */ talk: readonly MessageRow[]; me: string; bots: readonly { party: MailParty; now: BotNow }[]; clock?: () => number }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const [, again] = useState(0);
  const { sign, until } = threadSign({ thread, closed, talk, me, bots, now: clock() });
  // A sign ends when it said it would, with nothing arriving to say so.
  useEffect(() => {
    if (until === null) return;
    const timer = setTimeout(() => again((n) => n + 1), Math.min(MAX_WAIT_MS, Math.max(250, until - clock())));
    return () => clearTimeout(timer);
  }, [until, clock]);
  const words = { fontSize: look.sub, lineHeight: Math.round(look.sub * 1.45) };
  return (
    <View role="status" aria-live="polite" accessibilityLabel={sign === null ? undefined : `${shownName(sign.party)}: ${sign.words}`} style={sign === null ? null : styles.line} testID="agent-mail-sign">
      {sign === null ? null : sign.kind === "working" ? (
        <>
          <MailFace party={sign.party} size={24} working />
          <Text numberOfLines={2} style={[styles.words, words]}>{sign.words}</Text>
        </>
      ) : (
        <SketchBox look={sign.marked ? "statusLine" : null} color={sign.kind === "stopped" ? colors.crit : colors.warn} seed={`mail:${sign.words}`} style={styles.marked}>
          <Text style={[styles.words, words]}>{sign.words}</Text>
        </SketchBox>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    line: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 24 },
    marked: { alignSelf: "flex-start" },
    words: { color: colors.muted, flexShrink: 1 },
  });

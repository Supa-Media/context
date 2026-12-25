/**
 * Over a chat's topics: Open and Done, as an inbox and its archive (Dev, 2026-12-24). While topics are picked it is
 * the bar that says how many and marks them done or unread, or puts them off, together.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { CheckBox } from "../../../design/components/CheckBox";
import { FocusRing } from "../../../design/components/FocusRing";
import { Icon } from "../../../design/components/Icon";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { LaterKey, type LaterKeyProps } from "./LaterKey";
import { useMailLook } from "./look";
import { BOX } from "./TopicRow";

export type TopicTab = "open" | "done";

export interface TopicHeadProps {
  tab: TopicTab;
  onTab: (tab: TopicTab) => void;
  /** How many are open, or null while more of them are still to be read. */
  open: number | null;
  done: number;
  /** How many are picked. */
  picked: number;
  /** Whether rows can be picked here: a pointer, on Open, with something in it. */
  picks: boolean;
  /** Rows here keep room for a box, so the tabs keep their place when there is none to draw. */
  room: boolean;
  onAll: () => void;
  onClear: () => void;
  onDone: () => void;
  /** Absent where nothing picked has been read, so there is nothing to mark. */
  onUnread?: () => void;
  /** Putting them off, where each is the reader's turn. */
  later?: Pick<LaterKeyProps, "off" | "now" | "onPut" | "onWhen">;
  /** They are being marked done. */
  busy: boolean;
  /** Why the last ones were not, or null. */
  problem: string | null;
}

export function TopicHead({ tab, onTab, open, done, picked, picks, room, onAll, onClear, onDone, onUnread, later, busy, problem }: TopicHeadProps) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [focused, setFocused] = useState(false);
  const box = !picks ? (room ? <View style={styles.room} /> : null) : (
    <Pressable role="checkbox" aria-checked={picked > 0} accessibilityLabel={picked > 0 ? "Clear the selection" : "Select every open topic"} onPress={picked > 0 ? onClear : onAll} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} hitSlop={space.x1} style={styles.box} testID="agent-mail-topics-all">
      <CheckBox on={picked > 0} />
      <FocusRing visible={focused} radius={radii.sm} />
    </Pressable>
  );
  return (
    <View>
      <View style={[styles.head, look.compact && styles.headTouch]} role={picked > 0 ? "group" : undefined} aria-label={picked > 0 ? `${picked} selected` : undefined} testID="agent-mail-topics-head">
        {box}
        {picked > 0 ? (
          <>
            <Text role="status" style={[styles.count, { fontSize: look.row }]}>{`${picked} selected`}</Text>
            <Button kind="quiet" size="sm" label="Mark done" disabled={busy} onPress={onDone} icon={({ color }) => <Icon name="check" size={look.icon} color={color} />} style={styles.key} testID="agent-mail-topics-done" />
            {later === undefined ? null : <LaterKey {...later} subject={null} testID="agent-mail-topics-later" />}
            {onUnread === undefined ? null : <Button kind="quiet" size="sm" label="Mark as unread" disabled={busy} onPress={onUnread} icon={({ color }) => <Icon name="mail" size={look.icon} color={color} />} style={styles.key} testID="agent-mail-topics-unread" />}
            <TextLink label="Clear" onPress={onClear} testID="agent-mail-topics-clear" />
          </>
        ) : (
          <ViewSwitch<TopicTab>
            label="Show topics that are"
            value={tab}
            onChange={onTab}
            options={[
              { value: "open", label: "Open", count: open },
              { value: "done", label: "Done", count: done },
            ]}
            testID="agent-mail-topics-tab"
          />
        )}
      </View>
      {problem === null ? null : <Text variant="error" role="alert" style={[styles.problem, { fontSize: look.sub }]} testID="agent-mail-topics-problem">{problem}</Text>}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 40, paddingHorizontal: space.x3 },
    headTouch: { minHeight: 48, paddingHorizontal: 0 },
    box: { height: 32, justifyContent: "center" },
    room: { width: BOX },
    key: { alignSelf: "center" },
    count: { color: colors.text, fontWeight: "600", marginRight: space.x1 },
    problem: { paddingHorizontal: space.x3, paddingBottom: space.x2 },
  });

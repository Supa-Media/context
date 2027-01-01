/**
 * Over a chat's topics: Open and Done, as an inbox and its archive (Dev, 2026-12-24). While topics are picked it is
 * the bar that says how many and marks them done or unread, puts them off, or archives them, together.
 */

import { useLayoutEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View, type TextInput } from "react-native";
import { Button } from "../../../../design/components/Button";
import { CheckBox } from "../../../../design/components/CheckBox";
import { TextField } from "../../../../design/components/Input";
import { FocusRing } from "../../../../design/components/FocusRing";
import { Icon } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { ViewSwitch } from "../../../../design/components/ViewSwitch";
import { radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { isComposing } from "../../../../engine/composing";
import type { DoneFind } from "../data/useDoneFind";
import { Key } from "./Bits";
import { LaterKey, type LaterKeyProps } from "./LaterKey";
import { keepFocus } from "./keepFocus";
import { useMailLook } from "./look";
import { spacePresses } from "./Picking";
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
  /** Absent where none of them is the reader's to end. */
  onDone?: () => void;
  /** Absent where nothing picked has been read, so there is nothing to mark. */
  onUnread?: () => void;
  /** Putting them off. */
  later: Pick<LaterKeyProps, "off" | "now" | "onPut" | "onWhen">;
  onArchive: () => void;
  /** Why the last ones were not, or null. */
  problem: string | null;
  /** The field that finds a done topic; null on Open, and where nothing is done. */
  find: Pick<DoneFind, "on" | "q" | "type" | "toggle" | "takeFocus"> | null;
}

const FIND = "Search done topics";

export function TopicHead({ tab, onTab, open, done, picked, picks, room, onAll, onClear, onDone, onUnread, later, onArchive, problem, find }: TopicHeadProps) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [focused, setFocused] = useState(false);
  const field = useRef<TextInput>(null);
  const finding = find?.on === true;
  useLayoutEffect(() => {
    if (finding && find!.takeFocus()) field.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each time the field is drawn.
  }, [finding]);
  const escape = () => {
    find!.toggle();
    // Back to the key that opened it, not to the top of the page.
    if (Platform.OS === "web") document.querySelector<HTMLElement>('[data-testid="agent-mail-done-find"]')?.focus();
  };
  const box = !picks ? (room ? <View style={styles.room} /> : null) : (
    <Pressable role="checkbox" aria-checked={picked > 0} accessibilityLabel={picked > 0 ? "Clear the selection" : "Select every open topic"} onPress={picked > 0 ? onClear : onAll} {...spacePresses(picked > 0 ? onClear : onAll)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} hitSlop={space.x1} style={styles.box} testID="agent-mail-topics-all">
      <CheckBox on={picked > 0} />
      <FocusRing visible={focused} radius={radii.sm} />
    </Pressable>
  );
  return (
    <View>
      <View style={[styles.head, picked > 0 && styles.bar, look.compact && styles.headTouch]} role={picked > 0 ? "group" : undefined} aria-label={picked > 0 ? `${picked} selected` : undefined} testID="agent-mail-topics-head">
        {box}
        {picked > 0 ? (
          <>
            <Text role="status" style={[styles.count, { fontSize: look.row }]}>{`${picked} selected`}</Text>
            {onDone === undefined ? null : <Button kind="quiet" size="sm" label="Mark done" onPress={onDone} icon={({ color }) => <Icon name="check" size={look.icon} color={color} />} style={styles.key} testID="agent-mail-topics-done" />}
            <LaterKey {...later} subject={null} testID="agent-mail-topics-later" />
            <Button kind="quiet" size="sm" label="Archive" onPress={onArchive} icon={({ color }) => <Icon name="archive" size={look.icon} color={color} />} style={styles.key} testID="agent-mail-topics-archive" />
            {onUnread === undefined ? null : <Button kind="quiet" size="sm" label="Mark as unread" onPress={onUnread} icon={({ color }) => <Icon name="mail" size={look.icon} color={color} />} style={styles.key} testID="agent-mail-topics-unread" />}
            <TextLink label="Clear" onPress={() => (onClear(), keepFocus("agent-mail-topics-all", "agent-mail-topics-tab-open"))} testID="agent-mail-topics-clear" />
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
        {find === null ? null : (
          <View style={styles.find}>
            <Key icon="search" label={FIND} expanded={find.on} onPress={find.toggle} testID="agent-mail-done-find" />
          </View>
        )}
      </View>
      {find === null || !find.on ? null : (
        <TextField
          ref={field}
          label={FIND}
          labelHidden
          size={look.compact ? "lg" : "md"}
          leading={<Icon name="search" size={16} />}
          value={find.q}
          onChangeText={find.type}
          // The field keeps its keys from the page, so the page's own Escape never hears this one.
          onKeyPress={(event) => event.nativeEvent.key === "Escape" && !isComposing(event.nativeEvent) && escape()}
          autoCorrect={false}
          placeholder={FIND}
          testID="agent-mail-done-q"
        />
      )}
      {problem === null ? null : <Text variant="error" role="alert" style={[styles.problem, { fontSize: look.sub }]} testID="agent-mail-topics-problem">{problem}</Text>}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 40, paddingHorizontal: space.x3 },
    /** Its keys have room of their own around their words. */
    bar: { gap: space.x2 },
    headTouch: { minHeight: 48, paddingHorizontal: 0 },
    box: { height: 32, justifyContent: "center", outlineStyle: "none" } as never,
    room: { width: BOX },
    key: { alignSelf: "center" },
    count: { color: colors.text, fontWeight: "600", marginRight: space.x1 },
    find: { marginLeft: "auto" },
    problem: { paddingHorizontal: space.x3, paddingBottom: space.x2 },
  });

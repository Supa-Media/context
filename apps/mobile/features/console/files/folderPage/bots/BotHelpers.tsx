/**
 * The bot panel's Helpers: each session the bot started for deep work, a sub-agent of it with a thread of its own. The
 * ones at work are one row each, the task and how it is doing; the ended are folded under one line. A press opens the
 * helper's thread, where a person can read along and message it. Drawn only for a bot that has had a helper.
 */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { TextField } from "../../../../design/components/Input";
import { Icon } from "../../../../design/components/Icon";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useMailLook } from "../../../agentMail/parts/look";
import { endedLine, isLive, statusWords, type Helper } from "./botHelpers";

export function BotHelpers({
  helpers,
  now,
  open,
  selected,
  preview = false,
}: {
  preview?: boolean;
  helpers: readonly Helper[];
  now: number;
  open: (helper: Helper) => void;
  /** The path of the one open now. */ selected: string | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [showEnded, setShowEnded] = useState(false);
  const words = { fontSize: look.compact ? look.row : look.sub };
  const row = [styles.row, look.compact && styles.rowTouch];
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const matches = helpers.filter((helper) => helper.task.toLowerCase().includes(term));
  const ended = matches.filter((each) => !isLive(each));
  const active = matches.filter(isLive);
  const drawn = (helper: Helper) => {
    const status = statusWords(helper, now);
    return (
      <PressRow
        key={helper.path}
        onPress={() => open(helper)}
        selected={helper.path === selected}
        accessibilityLabel={`${helper.task}. ${status}.${helper.progress ? ` ${helper.progress}.` : ""} Open its thread`}
        style={row}
        hoverStyle={styles.on}
        selectedStyle={styles.on}
        testID={`bot-panel-helper-${helper.path}`}
      >
        <Text numberOfLines={1} style={[styles.task, words]}>
          {helper.task}
        </Text>
        <Text numberOfLines={1} style={[styles.muted, words]}>
          {status}
        </Text>
      </PressRow>
    );
  };
  return (
    <View>
      {preview ? (
        [...active, ...ended].slice(0, 3).map(drawn)
      ) : (
        <>
          <View style={styles.search}>
            <TextField label="Search helpers" labelHidden placeholder="Search helpers" value={query} onChangeText={setQuery} testID="bot-helper-search" />
          </View>
          {matches.length === 0 ? <Text style={[styles.muted, styles.search]}>No matches</Text> : null}
          {active.map(drawn)}
          {term || ended.length === 0 ? null : (
            <PressRow accessibilityLabel={endedLine(ended, now)} onPress={() => setShowEnded(!showEnded)} ariaExpanded={showEnded} style={row} hoverStyle={styles.on} testID="bot-panel-helpers-ended">
              <Text style={[styles.muted, words]}>{endedLine(ended, now)}</Text>
              <Icon name={showEnded ? "chevronDown" : "chevronRight"} size={12} />
            </PressRow>
          )}
          {showEnded || term ? ended.map(drawn) : null}
        </>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    search: { paddingHorizontal: space.x5 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 36, paddingVertical: 6, paddingHorizontal: space.x5 },
    rowTouch: { minHeight: 48 },
    on: { backgroundColor: colors.rowSelected },
    task: { flex: 1, color: colors.text },
    muted: { flexShrink: 0, color: colors.muted },
  });

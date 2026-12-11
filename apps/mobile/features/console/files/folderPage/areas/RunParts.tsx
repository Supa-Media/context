/**
 * The small pieces the bot runner's Setup rows, spend block and Add a bot flow share (`projects/bot-runner`): the
 * hand-rolled radiogroup Setup already draws for how a bot reaches Context (`BotSetup.tsx`, `ways`), a list of options
 * with a check and a price, the editor's foot (Applies on next wake, Cancel, Save), and a thin meter. Built from the
 * app's tokens; no capsule chips and no status pills (UI guide, sections 3 and 7).
 */

import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";

export interface Way<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly disabled?: boolean;
}

/** One of a few words, the pick drawn solid, as Setup's "Webhook / Checks in every 15 min" is. */
export function Ways<T extends string>({ options, value, onPick, label, testID }: { options: readonly Way<T>[]; value: T; onPick: (id: T) => void; label: string; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.ways} role="radiogroup" accessibilityLabel={label}>
      {options.map((option) => (
        <Pressable
          key={option.id}
          role="radio"
          aria-checked={value === option.id}
          aria-disabled={option.disabled === true}
          disabled={option.disabled === true}
          onPress={() => onPick(option.id)}
          style={[styles.way, value === option.id && styles.wayOn, option.disabled === true && styles.off]}
          testID={`${testID}-${option.id}`}
        >
          <Text variant="treeMeta" style={value === option.id ? styles.wayWordOn : styles.wayWord}>
            {option.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** A short list to pick one from, each with a check and its meta on the right (a model and its price). */
export function OptionRows<T extends string>({ options, value, onPick, label, testID }: { options: readonly (Way<T> & { meta?: string })[]; value: T; onPick: (id: T) => void; label: string; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={styles.options} role="radiogroup" accessibilityLabel={label}>
      {options.map((option) => {
        const on = value === option.id;
        return (
          <Pressable
            key={option.id}
            role="radio"
            aria-checked={on}
            onPress={() => onPick(option.id)}
            style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.option, (on || hovered) && styles.optionOn]}
            testID={`${testID}-${option.id}`}
          >
            <View style={styles.check}>{on ? <Icon name="check" size={13} color={colors.text} /> : null}</View>
            <Text variant="tree" style={styles.optionWord} numberOfLines={1}>
              {option.label}
            </Text>
            {option.meta === undefined ? null : (
              <Text variant="treeMeta" numberOfLines={1}>
                {option.meta}
              </Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

/** An editor's foot: when it applies, then Cancel and Save at the trailing edge. */
export function EditFoot({ onCancel, onSave, busy, note = "Applies on next wake", saveLabel = "Save", testID }: { onCancel: () => void; onSave: () => void; busy: boolean; note?: string; saveLabel?: string; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.foot}>
      <Text variant="treeMeta" style={styles.grow}>
        {note}
      </Text>
      <Button label="Cancel" kind="quiet" size="sm" onPress={onCancel} testID={`${testID}-cancel`} />
      <Button label={busy ? "Saving…" : saveLabel} kind="primary" size="sm" disabled={busy} onPress={onSave} testID={`${testID}-save`} />
    </View>
  );
}

/** A thin bar for how much of today's limit is spent; the warn colour at the limit. */
export function Meter({ pct, full }: { pct: number; full: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.track} role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} testID="bot-spend-meter">
      <View style={[styles.fill, full && styles.fillFull, { width: `${pct}%` }]} />
    </View>
  );
}

/** A muted line, or a warn one. */
export function Note({ children, warn = false, testID }: { children: React.ReactNode; warn?: boolean; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text variant="treeMeta" style={warn ? styles.warn : undefined} {...(testID === undefined ? {} : { testID })}>
      {children}
    </Text>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ways: { flexDirection: "row", flexWrap: "wrap", gap: space.x2 },
    way: { paddingVertical: 3, paddingHorizontal: space.x3, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.lineStrong },
    wayOn: { borderColor: colors.text, backgroundColor: colors.text },
    wayWord: { color: colors.text, fontWeight: "600" },
    wayWordOn: { color: colors.surface, fontWeight: "600" },
    off: { opacity: 0.45 },
    options: { padding: space.x1, borderRadius: radii.card, backgroundColor: colors.surface },
    option: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 34, paddingHorizontal: space.x2, borderRadius: radii.sm },
    optionOn: { backgroundColor: colors.rowSelected },
    check: { width: 14, alignItems: "center" },
    optionWord: { flexGrow: 1, flexShrink: 1, minWidth: 0, color: colors.text },
    foot: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    track: { height: 3, borderRadius: 2, backgroundColor: colors.line, overflow: "hidden" },
    fill: { height: 3, backgroundColor: colors.accent },
    fillFull: { backgroundColor: colors.warn },
    warn: { color: colors.warnText },
  });

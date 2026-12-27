/**
 * The small pieces the bot runner's Setup rows, spend block and Add a bot flow share (`projects/bot-runner`): the
 * hand-rolled radiogroup Setup already draws for how a bot reaches Context (`BotSetup.tsx`, `ways`), a list of options
 * with a check and a price, the editor's foot (Applies on next run, Cancel, Save), and a thin meter. Built from the
 * app's tokens; no capsule chips and no status pills (UI guide, sections 3 and 7).
 */

import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { SolidButton } from "../../../../design/components/SolidButton";
import { Icon } from "../../../../design/components/Icon";
import { SwipeChoice } from "../../../../design/components/sketch/SwipeChoice";
import { Text } from "../../../../design/components/Text";
import { layout, radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { RowText } from "./RowText";

export interface Way<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly disabled?: boolean;
}

/** One of a few words, the pick swiped with the highlighter (`SwipeChoice`, UI guide section 3: no capsule and no fill). */
export function Ways<T extends string>({ options, value, onPick, label, testID }: { options: readonly Way<T>[]; value: T; onPick: (id: T) => void; label: string; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.ways} role="radiogroup" accessibilityLabel={label}>
      {options.map((option) => {
        const off = option.disabled === true;
        return (
          <View
            key={option.id}
            role="radio"
            aria-checked={value === option.id}
            aria-disabled={off}
            pointerEvents={off ? "none" : "auto"}
            style={off ? styles.off : undefined}
            testID={`${testID}-${option.id}`}
          >
            <SwipeChoice label={option.label} on={value === option.id} onPress={() => onPick(option.id)} style={styles.wayTarget} />
          </View>
        );
      })}
    </View>
  );
}

/** A short list to pick one from, each with a check and its meta on the right (a model and its price). */
export function OptionRows<T extends string>({ options, value, onPick, label, testID }: { options: readonly (Way<T> & { meta?: string })[]; value: T; onPick: (id: T) => void; label: string; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.options} role="radiogroup" accessibilityLabel={label}>
      {options.map((option) => {
        const on = value === option.id;
        // One that can't be picked stays listed, dimmed, with why in its meta (UI guide section 7, Disabled).
        const off = option.disabled === true;
        return (
          <Pressable
            key={option.id}
            role="radio"
            aria-checked={on}
            aria-disabled={off}
            disabled={off}
            onPress={() => onPick(option.id)}
            style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.option, on && styles.optionOn, hovered === true && !on && !off && styles.optionHover, off && styles.off]}
            testID={`${testID}-${option.id}`}
          >
            <View style={styles.check}>{on ? <Icon name="check" size={12} /> : null}</View>
            <RowText style={styles.optionWord} numberOfLines={1}>
              {option.label}
            </RowText>
            {option.meta === undefined ? null : (
              <Text variant="treeMeta" numberOfLines={1} style={styles.optionMeta}>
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
export function EditFoot({ touch = false, onCancel, onSave, busy, waiting = false, note = "Applies on next run", saveLabel = "Save", testID }: { touch?: boolean; onCancel: () => void; onSave: () => void; busy: boolean; /** Save waits for a check that hasn't answered. */ waiting?: boolean; note?: string; saveLabel?: string; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.foot}>
      <Text variant="treeMeta" style={styles.grow}>
        {note}
      </Text>
      <Button label="Cancel" kind="quiet" size={touch ? "lg" : "sm"} onPress={onCancel} testID={`${testID}-cancel`} />
      <SolidButton label={busy ? "Saving…" : saveLabel} size={touch ? "lg" : "sm"} disabled={busy || waiting} onPress={onSave} testID={`${testID}-save`} />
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
    ways: { flexDirection: "row", flexWrap: "wrap", gap: space.x1 },
    off: { opacity: 0.45 },
    wayTarget: { minHeight: layout.minTouchTarget },
    options: { padding: space.x1, borderRadius: radii.card, backgroundColor: colors.surface },
    option: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: layout.minTouchTarget, paddingHorizontal: space.x2, borderRadius: radii.sm },
    optionOn: { backgroundColor: colors.rowSelected },
    optionHover: { backgroundColor: colors.chipFill },
    check: { width: 14, alignItems: "center" },
    optionWord: { flexGrow: 1, flexShrink: 1, minWidth: 0, color: colors.text },
    // Where both don't fit, the grey words give way before the name does.
    optionMeta: { flexShrink: 20, minWidth: 0 },
    foot: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    track: { height: 3, borderRadius: radii.xs, backgroundColor: colors.line, overflow: "hidden" },
    fill: { height: 3, borderRadius: radii.xs, backgroundColor: colors.accent },
    fillFull: { backgroundColor: colors.warn },
    warn: { color: colors.warnText },
  });

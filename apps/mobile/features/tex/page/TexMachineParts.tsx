import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { T, THUMB, useWide } from "./TexPageParts";
import type { DotTone } from "./texMachineFormat";
import { pointerType } from "../../design/tokens";
import { radii } from "../../design/tokens/radii";
import { Button as SharedButton } from "../../design/components/Button";
import type { IconName } from "../../design/components/icons/names";
import { StatusIcon, StatusWords } from "../../design/components/StatusWords";
import { TextLink } from "../../design/components/TextLink";

/**
 * The few pieces the machine screens add to the Tex page's own parts, each the
 * artboard kit's class of the same name (`tex-machines-artboards/kit/kit.css`):
 * `.dot`, `.pips`, `.stepper`, `.btn`, `.meter`, `.notice`. A component never
 * names a colour; the tokens do.
 */

/** A machine's state, or what a wait is on: the kit's small drawn icon and words. An offline machine is words alone. */
export function DotLine({ tone, children, testID }: { tone: DotTone; children: ReactNode; testID?: string }) {
  return (
    <StatusWords tone={tone === "ok" ? "ok" : tone === "warn" ? "waiting" : "quiet"} testID={testID}>
      {children}
    </StatusWords>
  );
}

/** `.pips`: one square per slot, filled while busy, dashed when the machine cannot take work. */
export function Pips({ slots, busy, off = false, testID }: { slots: number; busy: number; off?: boolean; testID?: string }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", gap: 3 }} testID={testID} accessibilityLabel={`${busy} of ${slots} busy`}>
      {Array.from({ length: slots }, (_, i) => {
        const filled = i < busy && !off;
        return (
          <View
            key={i}
            style={{
              width: 9,
              height: 9,
              borderRadius: 3,
              borderWidth: 1,
              borderStyle: off ? "dashed" : "solid",
              borderColor: filled ? colors.accent : colors.controlLine,
              backgroundColor: filled ? colors.accent : "transparent",
              opacity: off ? 0.7 : 1,
            }}
          />
        );
      })}
    </View>
  );
}

/** `.stepper`: − n +, between `min` and `max`. */
export function Stepper({
  value,
  min,
  max,
  onChange,
  label,
  testID,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  label: string;
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const step = (by: number) => {
    const next = Math.min(max, Math.max(min, value + by));
    if (next !== value) onChange(next);
  };
  return (
    <View style={styles.stepper} testID={testID}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Fewer ${label}`} disabled={value <= min} onPress={() => step(-1)} style={styles.stepEnd} testID={`${testID}-less`}>
        <T size={16} tone="muted" line={1.6} style={value <= min ? { opacity: 0.4 } : null}>
          −
        </T>
      </Pressable>
      <View style={styles.stepValue}>
        <T size={13} weight="600" line={2.1} testID={`${testID}-value`}>
          {String(value)}
        </T>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`More ${label}`} disabled={value >= max} onPress={() => step(1)} style={styles.stepEnd} testID={`${testID}-more`}>
        <T size={16} tone="muted" line={1.6} style={value >= max ? { opacity: 0.4 } : null}>
          +
        </T>
      </Pressable>
    </View>
  );
}

export type ButtonLook = "primary" | "outline" | "danger" | "quiet";

/** `.btn`: 36 high, radius 8. One `primary` per screen. */
export function Button({
  label,
  onPress,
  look = "outline",
  disabled = false,
  grow = false,
  testID,
}: {
  label: string;
  onPress: () => void;
  look?: ButtonLook;
  disabled?: boolean;
  /** Fill the row on a phone, as the approval card's buttons do. */
  grow?: boolean;
  testID?: string;
}) {
  return (
    <SharedButton
      label={label}
      kind={look === "primary" ? "primary" : "quiet"}
      size="md"
      disabled={disabled}
      onPress={onPress}
      style={grow ? { flexGrow: 1, alignSelf: "center" } : { alignSelf: "center" }}
      testID={testID}
    />
  );
}

/** `.btns`: buttons in a row, and a quiet aside after them that drops under them on a phone when asked. */
export function ButtonRow({ children, aside, hideAsideOnPhone = false }: { children: ReactNode; aside?: string; hideAsideOnPhone?: boolean }) {
  const wide = useWide();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      {children}
      {aside && (wide || !hideAsideOnPhone) ? (
        <T size={13} tone="muted" style={{ marginLeft: wide ? 4 : 0, flexShrink: 1 }}>
          {aside}
        </T>
      ) : null}
    </View>
  );
}

/** `.meter`: a 6-high bar, warn-toned when full. */
export function Meter({ fraction, full = false, testID }: { fraction: number; full?: boolean; testID?: string }) {
  const colors = useColors();
  const f = Math.max(0, Math.min(1, fraction));
  return (
    <View style={{ height: 6, borderRadius: radii.pill, backgroundColor: colors.line, overflow: "hidden", marginTop: 8 }} testID={testID}>
      <View style={{ width: `${f * 100}%`, height: "100%", borderRadius: radii.pill, backgroundColor: full ? colors.warn : colors.accent }} />
    </View>
  );
}

/** `.notice`: a card that says what is wrong, with at most one way out. */
export function Notice({ children, action, testID }: { children: ReactNode; action?: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.notice} testID={testID}>
      <View style={styles.noticeIcon}>
        <StatusIcon tone="waiting" />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 10 }}>
        <T line={1.5}>
          {children}
        </T>
        {action ? <View style={{ alignSelf: "flex-start" }}>{action}</View> : null}
      </View>
    </View>
  );
}

/** The icon a machine is drawn with: your own computer, or Tex's cloud. */
export const machineIcon = (kind: "machine" | "cloud"): IconName => (kind === "cloud" ? "cloudCheck" : "laptop");

/** A link word on the right of a row: "How to add it", "Change", "Review". */
export function RowLink({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  const wide = useWide();
  return <TextLink label={label} onPress={onPress} style={[{ fontSize: pointerType.meta }, wide ? null : THUMB]} testID={testID} />;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    stepper: {
      flexDirection: "row",
      alignItems: "center",
      height: 30,
      borderWidth: 1,
      borderColor: colors.lineStrong,
      borderRadius: radii.control,
      flexShrink: 0,
    },
    stepEnd: { width: 30, alignItems: "center", justifyContent: "center", height: 28 },
    stepValue: { minWidth: 30, paddingHorizontal: 4, alignItems: "center", borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.line, height: 28, justifyContent: "center" },
    notice: {
      flexDirection: "row",
      gap: 10,
      alignItems: "flex-start",
      borderWidth: 1,
      borderColor: colors.lineStrong,
      borderRadius: radii.popup,
      padding: 18,
    },
    noticeIcon: { height: 22, justifyContent: "center" },
  });

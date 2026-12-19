import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { PressRow } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Menu } from "../../../../design/components/Menu";
import { Text } from "../../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { radii, space } from "../../../../design/tokens";
import type { MenuItem } from "../../menuItem";
import { OwnerFace, type Face } from "../Glyphs";

/**
 * The bots page's delegate bar (SUPA-194, placement A; Urkel's mock in `projects/delegate-seat/brief.md`, chosen by
 * Seyi and Steve Jobs, Dec 9 2026): the reader's own delegate seat and missed-asks bot, one card above the bot list,
 * each a dropdown of the reader's own bots. Read and set through the gateway (`/files/seat`, `live/seatRoute.js`), the
 * same code `manage area { seat, dead_letter }` runs, so the bar is drawn only while CONTEXT_DELEGATE_SEAT is on for
 * the reader. The picker is today's Menu, until Sayo picks a bot picker (t_tsnd).
 */

export interface SeatState {
  readonly on: boolean;
  readonly seat?: string;
  readonly dead_letter?: string;
  readonly bots?: readonly { readonly name: string; readonly mail: string }[];
  /** Set when the seat couldn't be read: why, in the bar's words. The bar says it rather than hiding. */
  readonly failed?: string;
}

export type SeatField = "seat" | "dead_letter";

export interface SeatIO {
  /** The reader's seat, or null where the gateway did not answer. */
  load: () => Promise<SeatState | null>;
  /** Sets one field; the new state, or the gateway's words when it refused. */
  set: (field: SeatField, bot: string | null) => Promise<SeatState | { error: string }>;
}

/** The two dropdowns, in the order the mock reads them. */
export const SEAT_FIELDS: readonly { field: SeatField; label: string }[] = [
  { field: "seat", label: "Your delegate" },
  { field: "dead_letter", label: "Missed asks go to" },
];

const NOTE_ID = "__note";

/** The menu for one field, as the mock draws it: the reader's own bots, the one set now checked, then why no one else's is there. */
export function seatItems(state: SeatState, field: SeatField): MenuItem<string>[] {
  const now = (field === "seat" ? state.seat : state.dead_letter) ?? "";
  const bots = state.bots ?? [];
  return [
    ...bots.map((bot) => ({
      id: bot.name,
      label: bot.name,
      checked: bot.name.toLowerCase() === now.toLowerCase(),
      testID: `seat-${field}-${bot.mail}`,
    })),
    { id: NOTE_ID, label: bots.length === 0 ? "You have no bots yet" : "Only your own bots are listed", disabled: true, separatorBefore: bots.length > 0 },
  ];
}

export function DelegateBar({ io, faceOf, compact = false }: { io: SeatIO; faceOf: (who: string) => Face; compact?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const [state, setState] = useState<SeatState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void io.load().then((found) => live && setState(found));
    return () => {
      live = false;
    };
  }, [io]);
  if (state?.failed !== undefined) {
    return (
      <View style={styles.bar} testID="delegate-bar">
        <Text variant="treeMeta" role="alert" style={styles.problem} testID="delegate-bar-failed">
          {`Your delegate couldn't be read. ${state.failed}`}
        </Text>
      </View>
    );
  }
  if (state === null || !state.on) return null;
  const choose = async (field: SeatField, bot: string) => {
    setProblem(null);
    const answer = await io.set(field, bot);
    if ("error" in answer) setProblem(answer.error);
    else setState(answer);
  };
  return (
    <View style={styles.bar} testID="delegate-bar">
      <View style={styles.pairs}>
        {SEAT_FIELDS.map(({ field, label }) => (
          <SeatDrop key={field} compact={compact} field={field} label={label} state={state} faceOf={faceOf} onChoose={(bot) => void choose(field, bot)} />
        ))}
      </View>
      {problem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem} testID="delegate-bar-problem">
          {problem}
        </Text>
      )}
    </View>
  );
}

function SeatDrop({ compact, field, label, state, faceOf, onChoose }: { compact: boolean; field: SeatField; label: string; state: SeatState; faceOf: (who: string) => Face; onChoose: (bot: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const trigger = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | undefined>(undefined);
  const value = (field === "seat" ? state.seat : state.dead_letter) ?? "";
  const show = () => {
    trigger.current?.measureInWindow((x, y, _width, height) => setAnchor({ x, y: y + height + 4 }));
    setOpen(true);
  };
  return (
    <View style={styles.pair}>
      <Text variant="treeMeta" style={[styles.key, compact && styles.keyPhone]}>
        {label}
      </Text>
      <View ref={trigger}>
        <PressRow
          accessibilityLabel={`${label}: ${value === "" ? "none" : value}`}
          ariaHasPopup="menu"
          ariaExpanded={open}
          radius={radii.sm}
          style={[styles.drop, compact && styles.dropPhone]}
          hoverStyle={styles.dropOn}
          testID={`delegate-bar-${field}`}
          onPress={show}
        >
          {value === "" ? null : <OwnerFace face={faceOf(value)} size={18} />}
          <Text variant={compact ? "treeTouch" : "tree"} numberOfLines={1} style={value === "" ? styles.none : undefined}>
            {value === "" ? "None" : value}
          </Text>
          <Icon name="chevronDown" size={12} color={colors.muted} />
        </PressRow>
      </View>
      {open ? (
        <Menu<string>
          items={seatItems(state, field)}
          title={label}
          anchor={anchor}
          onSelect={(id) => {
            setOpen(false);
            if (id !== NOTE_ID) onChoose(id);
          }}
          onDismiss={() => setOpen(false)}
        />
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // A plain line on the paper, as the approved mock draws it: no box, no tint, a hairline under it (main grade, Dec 15).
    bar: { gap: space.x1, paddingVertical: space.x2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    pairs: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x4, rowGap: space.x1 },
    pair: { flexDirection: "row", alignItems: "center", gap: 6 },
    // Baseline with the value beside it (UI/UX audit, Dec 9); on a phone the two lines line up under each other.
    key: { color: colors.muted, lineHeight: 18 },
    keyPhone: { minWidth: 118 },
    drop: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 26, paddingHorizontal: 6 },
    // A thumb's target (UI guide §5).
    dropPhone: { minHeight: 44 },
    dropOn: { backgroundColor: colors.surface3 },
    none: { color: colors.muted },
    problem: { color: colors.warnText },
  });

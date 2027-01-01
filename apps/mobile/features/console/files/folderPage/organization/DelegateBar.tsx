import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { PressRow } from "../../../../design/components/Button";
import { ListGroup, ListRow } from "../../../../design/components/ListRow";
import { Icon } from "../../../../design/components/Icon";
import { Menu } from "../../../../design/components/Menu";
import { useMenuAnchor } from "../../../../design/components/menuAnchor";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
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
  { field: "seat", label: "Your executive assistant" },
  { field: "dead_letter", label: "Missed asks go to" },
];

const NOTE_ID = "__note";

/** The menu for one field, as the mock draws it: the reader's own bots, the one set now checked, then why no one else's is there. */
export function seatItems(state: SeatState, field: SeatField): MenuItem<string>[] {
  const now = (field === "seat" ? state.seat : state.dead_letter) ?? "";
  const bots = state.bots ?? [];
  // Tex can be the assistant, and has no inbox check to find missed asks in (Seyi, Dec 23 2026).
  const listed = field === "seat" ? [{ name: "Tex", mail: "tex" }, ...bots] : bots;
  return [
    ...listed.map((bot) => ({
      id: bot.name,
      label: bot.name,
      checked: bot.name.toLowerCase() === now.toLowerCase(),
      testID: `seat-${field}-${bot.mail}`,
    })),
    { id: NOTE_ID, label: bots.length === 0 ? "You have no bots yet" : "Only your own bots are listed", disabled: true, separatorBefore: listed.length > 0 },
  ];
}

export function DelegateBar({ io, faceOf, compact = false, rows = false }: { rows?: boolean; io: SeatIO; faceOf: (who: string) => Face; compact?: boolean }) {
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
  if (state === null || !state.on) return null;
  const choose = async (field: SeatField, bot: string) => {
    setProblem(null);
    const answer = await io.set(field, bot);
    if ("error" in answer) setProblem(answer.error);
    else setState(answer);
  };
  const fields = SEAT_FIELDS.map(({ field, label }) => (
    <SeatDrop key={field} rows={rows} compact={compact} field={field} label={label} state={state} faceOf={faceOf} onChoose={(bot) => void choose(field, bot)} />
  ));
  return (
    <View style={rows ? undefined : styles.bar} testID="delegate-bar">
      {rows ? <ListGroup>{fields}</ListGroup> : <View style={styles.pairs}>{fields}</View>}
      {problem === null ? null : (
        <Text variant="treeMeta" role="alert" style={styles.problem} testID="delegate-bar-problem">
          {problem}
        </Text>
      )}
    </View>
  );
}

function SeatDrop({ rows, compact, field, label, state, faceOf, onChoose }: { rows: boolean; compact: boolean; field: SeatField; label: string; state: SeatState; faceOf: (who: string) => Face; onChoose: (bot: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const trigger = useMenuAnchor();
  const [at, setAt] = useState<Anchor | null>(null);
  const value = (field === "seat" ? state.seat : state.dead_letter) ?? "";
  return (
    <View style={rows ? undefined : styles.pair}>
      {rows ? (
        <View ref={trigger.ref}>
          <ListRow icon={field === "seat" ? "person" : "mail"} title={label} side={value || "None"}
            testID={`delegate-bar-${field}`} onPress={() => trigger.measure(setAt)} />
        </View>
      ) : <>

      <Text variant="treeMeta" style={[styles.key, compact && styles.keyPhone]}>
        {label}
      </Text>
      <View ref={trigger.ref}>
        <PressRow
          accessibilityLabel={`${label}: ${value === "" ? "none" : value}`}
          ariaHasPopup="menu"
          ariaExpanded={at !== null}
          radius={radii.sm}
          style={[styles.drop, compact && styles.dropPhone]}
          hoverStyle={styles.dropOn}
          testID={`delegate-bar-${field}`}
          onPress={() => trigger.measure(setAt)}
        >
          {value === "" ? null : <OwnerFace face={faceOf(value)} size={18} />}
          <Text variant={compact ? "treeTouch" : "tree"} numberOfLines={1} style={value === "" ? styles.none : undefined}>
            {value === "" ? "None" : value}
          </Text>
          <Icon name="chevronDown" size={12} />
        </PressRow>
      </View>
      </>}
      {at !== null ? (
        <Menu<string>
          items={seatItems(state, field)}
          title={label}
          anchor={at}
          onSelect={(id) => {
            setAt(null);
            if (id !== NOTE_ID) onChoose(id);
          }}
          onDismiss={() => setAt(null)}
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
    keyPhone: { minWidth: 124 },
    drop: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 26, paddingHorizontal: 6 },
    // A thumb's target (UI guide §5).
    dropPhone: { minHeight: 44 },
    dropOn: { backgroundColor: colors.surface3 },
    none: { color: colors.muted },
    problem: { color: colors.warnText },
  });

/** Someone as a row: face, name and the position they hold, on one line. With `picked` it is a box to tick; with `chosen` it is the one of a list, checked at its end. */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { seatLine, shownName } from "../data/names";
import type { MailParty } from "../data/types";
import { MailFace } from "./Faces";
import { useMailLook } from "./look";

export function PartyRow({ party, onPress, picked, chosen, disabled = false, testID }: { party: MailParty; onPress: () => void; picked?: boolean; chosen?: boolean; disabled?: boolean; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  return (
    <PressRow
      accessibilityLabel={[shownName(party), seatLine(party)].filter(Boolean).join(", ")}
      {...(picked === undefined ? {} : { role: "checkbox" as const, ariaChecked: picked })}
      {...(chosen === undefined ? {} : { role: "radio" as const, ariaChecked: chosen })}
      disabled={disabled}
      onPress={onPress}
      radius={radii.card}
      style={[styles.row, look.compact && styles.rowTouch, disabled && styles.off]}
      hoverStyle={styles.hover}
      testID={testID}
    >
      {picked === undefined ? null : <View style={[styles.box, picked && styles.full]}>{picked ? <Icon name="check" size={12} color={colors.primaryLabel} /> : null}</View>}
      <PartyWords party={party} end={chosen === true ? <Icon name="check" size={16} /> : null} />
    </PressRow>
  );
}

/** The face, the name and the position, for a row that holds something else at its end. */
export function PartyWords({ party, name, end = null }: { party: MailParty; name?: string; end?: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <>
      <MailFace party={party} size={look.face} />
      <View style={styles.words}>
        <Text numberOfLines={1} style={[styles.name, { fontSize: look.row, lineHeight: 20 }]}>{name ?? shownName(party)}</Text>
        {seatLine(party) === "" ? null : <Text numberOfLines={1} style={[styles.seat, { fontSize: look.seat, lineHeight: 20 }]}>{seatLine(party)}</Text>}
      </View>
      {end}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, height: 36, paddingHorizontal: space.x2, borderRadius: radii.control },
    rowTouch: { height: 48, gap: space.x3, borderRadius: radii.card },
    off: { opacity: 0.5 },
    hover: { backgroundColor: colors.rowSelected },
    box: { width: 18, height: 18, borderRadius: radii.xs, borderWidth: 1.5, borderColor: colors.muted, alignItems: "center", justifyContent: "center", marginRight: space.x1 },
    full: { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill },
    name: { color: colors.text, flexShrink: 1 },
    words: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: space.x2 },
    seat: { color: colors.muted, flex: 1, flexShrink: 1_000_000 },
  });

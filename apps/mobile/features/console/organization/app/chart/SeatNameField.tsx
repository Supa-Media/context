import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { TextField } from "../../../../design/components/Input";
import { problemWith } from "../edits";
import type { OrgSeat } from "../model";
import { mark } from "./cardParts";
import { useCardOrg } from "./still";

/**
 * A position's name, written where it stands after two presses on its card (Seyi, 2026-12-25). Enter or a press elsewhere
 * keeps it, Escape or an empty name leaves it as it was. The keyboard is then back on the card, unless it went elsewhere.
 */
export function SeatNameField({ seat }: { seat: OrgSeat }) {
  const ui = useCardOrg();
  const [title, setTitle] = useState(seat.title);
  useEffect(
    () => () =>
      void setTimeout(() => {
        const at = document.activeElement;
        if (at === null || at === document.body) document.querySelector<HTMLElement>(`[data-testid="org-seat-${seat.id}"]`)?.focus();
      }),
    [seat.id],
  );
  // Enter takes the field away, and that is a blur too.
  const ended = useRef(false);
  const end = (keep: boolean) => {
    if (ended.current) return;
    ended.current = true;
    ui.setNaming(null);
    const said = title.trim();
    if (keep && said !== seat.title && problemWith(ui.model, { kind: "seat.set", id: seat.id, title: said }) === null) ui.edit({ kind: "seat.set", id: seat.id, title: said });
  };
  return (
    <View style={styles.field} {...mark({ still: "" })}>
      <TextField
        label={`Rename ${seat.title}`}
        labelHidden
        size="sm"
        value={title}
        autoFocus
        selectTextOnFocus
        onChangeText={setTitle}
        onSubmitEditing={() => end(true)}
        onBlur={() => end(true)}
        onKeyPress={(e) => {
          if (e.nativeEvent.key !== "Escape") return;
          // The panel behind it closes on Escape too.
          e.stopPropagation();
          end(false);
        }}
        testID="org-card-name"
      />
    </View>
  );
}

const styles = StyleSheet.create({ field: { flex: 1, minWidth: 0, pointerEvents: "auto" } });

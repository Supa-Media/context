import { useState } from "react";
import { StyleSheet, View, type GestureResponderEvent } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { anchorFromEvent } from "../../../../design/components/menuAnchor";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { space } from "../../../../design/tokens";
import { problemWith } from "../edits";
import { HolderFace } from "../HolderFace";
import { areaName, areasRunBy, reports, seatIn, seatsHeldBy, under, type OrgSeat } from "../model";
import { holderWords, useOrg } from "../orgUi";
import { removedSaid, removingSays } from "./menuActs";
import { Group, MetricRow, PanelRow, PanelTitle } from "./panelParts";
import { HolderPicker, SeatPicker } from "./pickers";
import { HolderProjects } from "./HolderProjects";
import { WaitingOn } from "./WaitingOn";

/** A position: who holds it, what waits on them, the numbers it answers for, and where it sits. */
export function SeatPanel({ seat }: { seat: OrgSeat }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const [picking, setPicking] = useState<{ what: "holder" | "parent"; anchor?: Anchor } | null>(null);
  const { model } = ui;
  const { holder } = seat;
  const size = ui.compact ? "lg" : "md";
  const load = holder === null ? undefined : ui.load.get(holder.id);
  const areas = areasRunBy(model, seat.id);
  const metrics = areas.flatMap((area) => area.metrics.map((metric) => ({ area, metric })));
  const also = holder === null ? [] : seatsHeldBy(model, holder.id).filter((each) => each.id !== seat.id);
  const up = seatIn(model, seat.parent);
  const can = ui.canEdit && problemWith(model, { kind: "seat.set", id: seat.id }) === null;
  // Why it can't be removed is said, but not of a position that can't be changed at all: that is said once, above.
  const stays = problemWith(model, { kind: "seat.remove", id: seat.id });
  const pick = (what: "holder" | "parent") => (event: GestureResponderEvent) => {
    const anchor = anchorFromEvent(event);
    setPicking({ what, ...(anchor === undefined ? {} : { anchor }) });
  };
  const picker = picking === null ? null : { title: picking.what === "holder" ? "Held by" : "Reports to", onClose: () => setPicking(null), ...(picking.anchor === undefined ? {} : { anchor: picking.anchor }) };
  return (
    <>
      <View style={styles.who}>
        <HolderFace holder={holder} size={64} />
        <View>
          <PanelTitle>{seat.title}</PanelTitle>
          <Text variant="paneSub" style={styles.quiet} testID="org-panel-holder">{holderWords(holder)}</Text>
        </View>
      </View>
      <View style={styles.acts}>
        {reports(model, seat.id).length > 0 && ui.team?.id !== seat.id ? <Button kind="quiet" size={size} label="Only this team" onPress={() => ui.setTeam(seat.id)} testID="org-only-team" /> : null}
        {holder !== null && ui.openMail !== undefined ? <Button kind="quiet" size={size} label="Open mail" icon={({ size: glyph }) => <Icon name="mail" size={glyph === 18 ? 20 : 16} />} onPress={ui.openMail} testID="org-open-mail" /> : null}
        {holder === null && can ? <Button kind="quiet" size={size} label="Pick who holds it" hasPopup="menu" onPress={pick("holder")} testID="org-pick-holder" /> : null}
      </View>
      {holder === null || load === undefined ? null : <WaitingOn holder={holder} load={load} />}
      {holder === null ? null : <HolderProjects holder={holder} />}
      {ui.areasOn === false ? null : <Group title="Metrics">
        {metrics.map(({ area, metric }) => <MetricRow key={metric.id} area={area} metric={metric} />)}
        {/* An area with no number yet is still theirs to run. */}
        {areas.filter((area) => area.metrics.length === 0).map((area) => (
          <PanelRow key={area.id} name={areaName(model, area, ui.workspace.name)} sub="No metric yet" onPress={() => ui.openPanel({ kind: "area", id: area.id }, true)} testID={`org-panel-row-${area.id}`} />
        ))}
        {areas.length > 0 ? null : <Text variant="paneSub" style={styles.quiet}>No metric is set for this position.</Text>}
      </Group>}
      <Group title="The position">
        {up === null ? null : can ? <PanelRow label="Reports to" name={up.title} picks onPress={pick("parent")} testID="org-reports-to" /> : <PanelRow label="Reports to" name={up.title} testID="org-reports-to" />}
        {can ? <PanelRow label="Held by" name={holderWords(holder)} picks onPress={pick("holder")} testID="org-held-by" /> : <PanelRow label="Held by" name={holderWords(holder)} testID="org-held-by" />}
        {ui.canEdit && !can ? <Text variant="paneSub" style={styles.quiet} testID="org-seat-locked">You can’t change this position’s note.</Text> : null}
      </Group>
      {holder === null || also.length === 0 ? null : (
        <Group title={`${holder.name} also holds`}>
          {also.map((each) => <PanelRow key={each.id} name={each.title} onPress={() => ui.openPanel({ kind: "seat", id: each.id }, true)} testID={`org-panel-row-${each.id}`} />)}
        </Group>
      )}
      {can && seat.parent !== null ? (
        <View style={styles.end}>
          <Button
            kind="quiet"
            size={size}
            label="Remove this position"
            icon={({ size: glyph }) => <Icon name="trash" size={glyph === 18 ? 20 : 16} />}
            disabled={stays !== null}
            onPress={() => ui.edit({ kind: "seat.remove", id: seat.id }, removedSaid(model, seat.id))}
            testID="org-remove-seat"
          />
          <Text variant="paneSub" style={styles.quiet} testID="org-remove-says">{stays ?? removingSays(model, seat.id)}</Text>
        </View>
      ) : null}
      {picker === null ? null : picking!.what === "holder" ? (
        <HolderPicker {...picker} on={holder?.id ?? null} onPick={(next) => ui.edit({ kind: "seat.set", id: seat.id, holder: next })} />
      ) : (
        <SeatPicker {...picker} on={seat.parent} without={new Set([seat.id, ...under(model, seat.id).map((each) => each.id)])} onPick={(parent) => ui.edit({ kind: "seat.set", id: seat.id, parent })} />
      )}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    who: { gap: space.x3, alignItems: "flex-start" },
    quiet: { color: colors.muted },
    end: { gap: space.x2, marginTop: space.x6, alignItems: "flex-start" },
    acts: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, marginTop: space.x4 },
  });

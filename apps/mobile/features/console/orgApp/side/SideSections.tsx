import { useMemo } from "react";
import { StyleSheet } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { Text } from "../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { space } from "../../../design/tokens";
import { AccessoryGlyph } from "../../files/AccessoryGlyph";
import { HolderFace } from "../HolderFace";
import { areaName, seatIn } from "../model";
import { useOpenNow, useStillOrg } from "../chart/still";
import { holderWords } from "../orgUi";
import { isOpen, metricOpens } from "../panel/panelParts";
import { nowSaid } from "../panel/panelWords";
import { barOf, counted, waitedWords } from "../readingWords";
import { needsLook, searchOrg, teamRows } from "./sideLists";
import { SideHead, SideRow } from "./SideRow";

const FACE = 28;

/** A phone opens on the list, so it says where the chart and the office are. */
export function OpenWhole() {
  const ui = useStillOrg();
  const colors = useColors();
  return (
    <>
      <SideHead>Look at</SideHead>
      <SideRow lead={<AccessoryGlyph name="org" size={24} color={colors.accent} />} name="Chart" onPress={() => ui.setView("chart")} testID="org-side-chart" />
      <SideRow lead={<Icon name="home" size={24} />} name="Office" onPress={() => ui.setView("office")} testID="org-side-office" />
    </>
  );
}

export function Teams() {
  const ui = useStillOrg();
  const { model, top, team } = ui;
  const picked = team?.id ?? null;
  const rows = useMemo(() => teamRows(model, top, picked), [model, top, picked]);
  return (
    <>
      <SideHead>Teams</SideHead>
      {rows.map(({ seat, depth, count }) => {
        const everyone = seat.id === top?.id;
        return (
          <SideRow
            key={seat.id}
            lead={everyone ? <Icon name="people" size={ui.compact ? 24 : 20} /> : <HolderFace holder={seat.holder} size={24} />}
            name={everyone ? "Everyone" : seat.title}
            right={String(count)}
            says={counted(count, "position")}
            depth={Math.max(0, depth - 1)}
            on={seat.id === picked}
            marked
            onPress={() => ui.setTeam(everyone ? null : seat.id)}
            testID={`org-team-${seat.id}`}
          />
        );
      })}
    </>
  );
}

/** The few things most worth opening in the picked team. */
export function NeedsALook() {
  const ui = useStillOrg();
  const open = useOpenNow();
  const styles = useThemedStyles(makeStyles);
  const { model, inTeam, load, usual, now, reading } = ui;
  const look = useMemo(() => needsLook({ model, inTeam, load, usual, now, reading }), [model, inTeam, load, usual, now, reading]);
  const nothing = look.busy.length + look.off.length === 0 && look.vacant === null;
  return (
    <>
      <SideHead>Needs a look</SideHead>
      {look.busy.map(({ seat, holder, load: pile }) => (
        <SideRow
          key={seat.id}
          lead={<HolderFace holder={holder} size={FACE} />}
          name={holder.name}
          sub={`${pile.open} waiting${pile.oldestAt === null ? "" : `, oldest ${waitedWords(pile.oldestAt, now)}`}`}
          on={isOpen({ open }, { kind: "seat", id: seat.id })}
          onPress={() => ui.openPanel({ kind: "seat", id: seat.id })}
          testID={`org-look-${seat.id}`}
        />
      ))}
      {look.off.map(({ area, metric, reading: read }) => (
        <SideRow
          key={metric.id}
          lead={<HolderFace holder={seatIn(model, area.seat)?.holder ?? null} size={FACE} />}
          name={metric.name}
          sub={`${nowSaid(read)}, target ${barOf(metric.target ?? "")}`}
          on={isOpen({ open }, metricOpens(area, metric))}
          onPress={() => ui.openPanel(metricOpens(area, metric))}
          testID={`org-look-${metric.id}`}
        />
      ))}
      {look.vacant === null ? null : (
        <SideRow
          lead={<HolderFace holder={null} size={FACE} />}
          name={look.vacant.title}
          sub="Nobody holds this"
          on={isOpen({ open }, { kind: "seat", id: look.vacant.id })}
          onPress={() => ui.openPanel({ kind: "seat", id: look.vacant!.id })}
          testID={`org-look-${look.vacant.id}`}
        />
      )}
      {nothing ? <Text variant="rowSub" style={styles.quiet}>Nothing right now.</Text> : null}
    </>
  );
}

export function SearchResults({ query }: { query: string }) {
  const ui = useStillOrg();
  const open = useOpenNow();
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const { model } = ui;
  const found = useMemo(() => searchOrg(model, query, ui.workspace.name), [model, query, ui.workspace.name]);
  if (query.trim() === "") return <Text variant="rowSub" style={styles.quiet}>Type a position, a person, an area or a metric.</Text>;
  if (found.seats.length + found.areas.length + found.metrics.length === 0)
    return <Text variant="rowSub" role="status" style={styles.quiet} testID="org-search-none">{`Nothing here is called “${query.trim()}”.`}</Text>;
  return (
    <>
      {found.seats.length === 0 ? null : <SideHead>Positions</SideHead>}
      {found.seats.map((seat) => (
        <SideRow key={seat.id} lead={<HolderFace holder={seat.holder} size={FACE} />} name={seat.title} sub={holderWords(seat.holder)} on={isOpen({ open }, { kind: "seat", id: seat.id })} onPress={() => ui.openPanel({ kind: "seat", id: seat.id })} testID={`org-found-${seat.id}`} />
      ))}
      {found.areas.length === 0 ? null : <SideHead>Areas</SideHead>}
      {found.areas.map((area) => (
        <SideRow key={area.id} lead={<AccessoryGlyph name="org" size={20} color={colors.accent} />} name={areaName(model, area, ui.workspace.name)} sub={area.metrics[0]?.name ?? "No metric yet"} on={isOpen({ open }, { kind: "area", id: area.id })} onPress={() => ui.openPanel({ kind: "area", id: area.id })} testID={`org-found-${area.id}`} />
      ))}
      {found.metrics.length === 0 ? null : <SideHead>Metrics</SideHead>}
      {found.metrics.map(({ area, metric }) => {
        const read = ui.reading(metric);
        return (
          <SideRow key={metric.id} lead={<HolderFace holder={seatIn(model, area.seat)?.holder ?? null} size={FACE} />} name={metric.name} sub={areaName(model, area, ui.workspace.name)} {...(read?.status === "ok" && read.value !== null ? { right: read.value } : {})} on={isOpen({ open }, metricOpens(area, metric))} onPress={() => ui.openPanel(metricOpens(area, metric))} testID={`org-found-${metric.id}`} />
        );
      })}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({ quiet: { color: colors.frameMuted, paddingHorizontal: space.x2, paddingVertical: space.x2 } });

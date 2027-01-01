import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { leading, pointerType, space } from "../../../../design/tokens";
import { HolderFace } from "../HolderFace";
import { areaIn, areaName, areasInside, seatIn, type OrgArea, type OrgMetric } from "../model";
import { holderWords, useOrg } from "../orgUi";
import { MetricNow } from "./MetricNow";
import { Group, MetricRow, PanelRow, PanelTitle } from "./panelParts";

/** An area: what it is part of, its main number, who runs it, and what is inside. */
export function AreaPanel({ area }: { area: OrgArea }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const { model } = ui;
  const whole = area.id === model.root;
  // At the top level an area is part of the workspace, which has a page here only where it tracks a number of its own.
  const up = whole ? null : areaIn(model, area.parent ?? model.root);
  const [main, ...rest] = area.metrics;
  const inside = areasInside(model, area.id);
  const published = areaIn(ui.base, area.id) !== null;
  return (
    <>
      {up === null ? null : <PartOf says="Part of" area={up} />}
      <PanelTitle>{areaName(model, area, ui.workspace.name)}</PanelTitle>
      {area.about === "" ? null : <Text variant="paneSub" style={styles.about}>{area.about}</Text>}
      {main === undefined ? (
        <Group title="Its number">
          <Text variant="paneSub" style={styles.quiet} testID="org-panel-no-metric">No metric yet.{ui.canEdit ? " Add one from the menu above." : ""}</Text>
        </Group>
      ) : (
        <Group title={main.name}>
          <MetricNow area={area} metric={main} />
        </Group>
      )}
      <RunBy area={area} />
      {rest.length === 0 ? null : <Group title="Other metrics">{rest.map((metric) => <MetricRow key={metric.id} area={area} metric={metric} />)}</Group>}
      {inside.length === 0 ? null : (
        <Group title="Areas inside">
          {inside.map((each) =>
            each.metrics[0] === undefined ? (
              <PanelRow key={each.id} name={each.name} sub="No metric yet" onPress={() => ui.openPanel({ kind: "area", id: each.id }, true)} testID={`org-panel-row-${each.id}`} />
            ) : (
              <MetricRow key={each.id} area={each} metric={each.metrics[0]} name={each.name} sub={each.metrics[0].name} opens={{ kind: "area", id: each.id }} />
            ),
          )}
        </Group>
      )}
      {published && ui.openNote !== undefined ? (
        <View style={styles.page}>
          <Button kind="quiet" size={ui.compact ? "lg" : "md"} label="Open its page" onPress={() => ui.openNote!(area.id)} testID="org-open-page" />
        </View>
      ) : null}
    </>
  );
}

/** A metric that supports its area's main one. */
export function MetricPanel({ area, metric }: { area: OrgArea; metric: OrgMetric }) {
  return (
    <>
      <PartOf says="In" area={area} />
      <PanelTitle>{metric.name}</PanelTitle>
      <MetricNow area={area} metric={metric} />
      <RunBy area={area} />
    </>
  );
}

function PartOf({ says, area }: { says: string; area: OrgArea }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const name = areaName(ui.model, area, ui.workspace.name);
  return (
    <View style={styles.part}>
      <Text variant="paneSub" style={styles.quiet}>{says}</Text>
      <TextLink label={name} accessibilityLabel={`${says} ${name}`} onPress={() => ui.openPanel({ kind: "area", id: area.id }, true)} testID="org-part-of" />
    </View>
  );
}

function RunBy({ area }: { area: OrgArea }) {
  const ui = useOrg();
  const seat = seatIn(ui.model, area.seat);
  return (
    <Group title="Run by">
      {seat === null ? (
        <PanelRow name="No position runs it" lead={<HolderFace holder={null} size={28} />} testID="org-run-by" />
      ) : (
        <PanelRow name={holderWords(seat.holder)} sub={seat.title} lead={<HolderFace holder={seat.holder} size={28} />} onPress={() => ui.openPanel({ kind: "seat", id: seat.id }, true)} testID="org-run-by" />
      )}
    </Group>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    part: { flexDirection: "row", alignItems: "center", gap: space.x1 },
    quiet: { color: colors.muted },
    about: { marginTop: space.x2, color: colors.text2, lineHeight: leading(pointerType.ui, 1.55) },
    page: { marginTop: space.x6 },
  });

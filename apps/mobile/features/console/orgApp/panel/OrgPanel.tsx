/**
 * What is open, beside the chart or the office: a position, an area, one metric, or a metric's setup. Opening something
 * from inside it keeps the way back; on a phone it is a page of its own. An agent changes every fact here with the same
 * lines in the same notes (`publishPlan.ts`).
 */
import { useRef } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BackButton } from "../../../design/components/BackButton";
import { Button } from "../../../design/components/Button";
import { CloseButton } from "../../../design/components/CloseButton";
import { FocusReturn } from "../../../design/components/FocusReturn";
import { Icon } from "../../../design/components/Icon";
import { anchorFromEvent } from "../../../design/components/menuAnchor";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { layout, space } from "../../../design/tokens";
import { PhoneKey } from "../../phoneShell/PhoneKeys";
import { useEscape } from "../../agentMail/data/useEscape";
import { areaIn, areaName, metricIn, seatIn } from "../model";
import { useKeepsFocus } from "../../../design/useKeepsFocus";
import { useOrg, type OrgOpen, type OrgSubject, type OrgUi } from "../orgUi";
import { AreaPanel, MetricPanel } from "./AreaPanel";
import { SeatPanel } from "./SeatPanel";
import { SetupPanel } from "./SetupPanel";

export function OrgPanel() {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const { compact } = ui;
  const insets = useSafeAreaInsets();
  // A phone's page is still sliding off the screen once it is shut, and says what it said until it has gone.
  const last = useRef(ui.open);
  if (ui.open !== null) last.current = ui.open;
  const open = ui.open ?? (compact ? last.current : null);
  // A menu, a question or the search has already taken the key when one of them is up.
  useEscape(() => (ui.open === null ? false : (ui.close(), true)));
  // A phone's Back to the page before this one is drawn anew with it.
  const page = useRef<View | null>(null);
  useKeepsFocus(page, compact ? `${open?.kind}:${open?.id}` : "");
  if (open === null) return null;
  const before = ui.trail[ui.trail.length - 1];
  const subject: OrgSubject = { kind: open.kind === "setup" ? "metric" : open.kind, id: open.id };
  return (
    <View ref={page} style={compact ? [styles.fill, styles.ground] : styles.panel} role="complementary" aria-label="Details" testID="org-panel">
      {/* Shut, the keyboard is back on the card or row that opened it. */}
      <FocusReturn />
      <View style={[styles.head, compact && [styles.headTouch, { paddingTop: insets.top, height: insets.top + layout.phoneTopBar }]]}>
        {compact ? (
          <PhoneKey icon="chevronLeft" label={`Back to ${before === undefined ? pageUnder(ui) : nameOf(ui, before)}`} onPress={before === undefined ? ui.close : ui.back} testID="org-panel-back" />
        ) : before === undefined ? null : (
          <BackButton to={nameOf(ui, before)} onPress={ui.back} testID="org-panel-back" />
        )}
        <View style={styles.grow} />
        {ui.canEdit ? (
          <Button
            kind="icon"
            size={compact ? "lg" : "md"}
            label="Change it"
            hasPopup="menu"
            expanded={ui.menu !== null}
            icon={({ size }) => <Icon name="compose" size={size >= 18 ? 20 : 16} />}
            onPress={(event) => ui.askMenu(subject, anchorFromEvent(event))}
            style={styles.change}
            testID="org-panel-menu"
          />
        ) : null}
        {compact ? null : <CloseButton onPress={ui.close} testID="org-panel-close" />}
      </View>
      {/* Keyed, so another thing's page starts at its top. */}
      <ScrollView key={`${open.kind}:${open.id}`} style={[styles.fill, compact && styles.ground]} contentContainerStyle={[styles.body, compact && [styles.bodyTouch, { paddingBottom: space.x8 + insets.bottom }]]} keyboardShouldPersistTaps="handled">
        <Opened open={open} />
      </ScrollView>
    </View>
  );
}

function Opened({ open }: { open: OrgOpen }) {
  const { model } = useOrg();
  if (open.kind === "seat") {
    const seat = seatIn(model, open.id);
    return seat === null ? null : <SeatPanel seat={seat} />;
  }
  if (open.kind === "area") {
    const area = areaIn(model, open.id);
    return area === null ? null : <AreaPanel area={area} />;
  }
  const at = metricIn(model, open.id);
  if (at === null) return null;
  return open.kind === "setup" ? <SetupPanel area={at.area} metric={at.metric} /> : <MetricPanel area={at.area} metric={at.metric} />;
}

function nameOf(ui: OrgUi, open: OrgOpen): string {
  if (open.kind === "seat") return seatIn(ui.model, open.id)?.title ?? "";
  if (open.kind === "metric" || open.kind === "setup") return metricIn(ui.model, open.id)?.metric.name ?? "";
  const area = areaIn(ui.model, open.id);
  return area === null ? "" : areaName(ui.model, area, ui.workspace.name);
}
/** What a phone goes back to when nothing was opened before this. */
const pageUnder = (ui: OrgUi): string => (ui.listing ? ui.workspace.name : ui.view === "office" ? "Office" : "Chart");

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { width: layout.asideWidth, alignSelf: "stretch", borderLeftWidth: 1, borderLeftColor: colors.line, backgroundColor: colors.noteSheet },
    fill: { flex: 1, minHeight: 0, backgroundColor: colors.noteSheet },
    ground: { backgroundColor: colors.ground },
    head: { flexDirection: "row", alignItems: "center", minHeight: 52, paddingLeft: space.x5, paddingRight: space.x3, paddingTop: space.x2 },
    // A phone's page keeps to the edge its other pages do.
    headTouch: { paddingLeft: space.x4, paddingRight: space.x2 },
    grow: { flex: 1 },
    // A button stands at the top of a row unless told otherwise.
    change: { alignSelf: "center" },
    body: { paddingHorizontal: space.x5, paddingTop: space.x1, paddingBottom: space.x8 },
    bodyTouch: { paddingHorizontal: space.x4 },
  });

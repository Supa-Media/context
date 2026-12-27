/**
 * The Organization app on a phone (Dev approved the mock on 2026-12-27): the same chart and office as a computer's,
 * under the Work tab's own top. The list that stands beside them there is a page here, opened by the team's name, and
 * so is whatever is opened from the chart; each slides in over the chart, which stays where it was left.
 */
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { Text } from "../../../design/components/Text";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { layout, leading, space, touchType } from "../../../design/tokens";
import { usePhoneWorkPage } from "../../phoneShell/PhoneShellContext";
import { PhoneWorkTop } from "../../phoneShell/PhoneWorkTop";
import { PushedPage } from "../../phoneShell/PushedPage";
import { useHardwareBack } from "../../phoneShell/useHardwareBack";
import { OrgSide } from "../OrgSide";
import { teamLine, teamWords, useOrg } from "../orgUi";
import { OrgPanel } from "../panel/OrgPanel";
import { counted, standingOf } from "../readingWords";
import { PublishFailed, Waiting, type OrgBarProps } from "../Waiting";

export function OrgPhone({ bar, children }: { bar: OrgBarProps; children: ReactNode }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const back = ui.open !== null ? ui.back : ui.listing ? () => ui.setListing(false) : null;
  const add = (what: "seat" | "area") => () => ui.setAsking({ what, parent: null });
  usePhoneWorkPage(true, { back, news: ui.canEdit ? { position: add("seat"), area: add("area") } : {} });
  // What is open has an address, which Android's own Back leaves; the list has none.
  useHardwareBack(ui.listing && ui.open === null, () => ui.setListing(false));
  return (
    <PushedPage over={ui.open !== null ? <OrgPanel /> : ui.listing ? <OrgSide /> : null} onBack={() => back?.()}>
      <View style={styles.page}>
        <PhoneWorkTop />
        <TeamRow {...bar} />
        <View style={styles.view}>{children}</View>
      </View>
    </PushedPage>
  );
}

/** Whose team is drawn, and Chart or Office; while changes wait, Undo and Publish stand in place of those two. */
function TeamRow(props: OrgBarProps) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const waiting = ui.edits.length > 0;
  const line = teamLine(ui, (reading) => standingOf(reading) === "good");
  return (
    <View style={styles.rows}>
      <View style={styles.row} testID="org-bar">
        <Pressable onPress={() => ui.setListing(true)} accessibilityRole="button" accessibilityLabel={`${teamWords(ui)}, ${line}. Teams and what the chart shows`} style={({ pressed }) => [styles.team, pressed && styles.pressed]} testID="org-teams">
          <Text numberOfLines={1} style={styles.name}>{teamWords(ui)}</Text>
          <Icon name="chevronDown" size={16} color={styles.count.color} />
          {ui.everyone && !waiting ? <Text numberOfLines={1} style={styles.count}>{counted(ui.inTeam.size, "position")}</Text> : null}
        </Pressable>
        {waiting ? (
          <Waiting {...props} />
        ) : (
          <ViewSwitch
            options={[{ value: "chart", label: "Chart" }, { value: "office", label: "Office" }]}
            value={ui.view}
            onChange={ui.setView}
            label="Show the organization as"
            minOptionHeight={layout.minTouchTarget}
            labelSize={touchType.ui}
            testID="org-app-view"
            optionTestID={(value) => `org-app-view-${value}`}
          />
        )}
      </View>
      {props.areasFailed ? <Text variant="paneSub" style={styles.failed}>The areas could not be read just now</Text> : null}
      <PublishFailed {...props} />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.ground },
    view: { flex: 1, minHeight: 0 },
    rows: { borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.line },
    row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.x3, height: layout.minTouchTarget + space.x1, paddingHorizontal: space.x4 },
    team: { flexShrink: 1, minWidth: 0, minHeight: layout.minTouchTarget, flexDirection: "row", alignItems: "center", gap: space.x2 },
    pressed: { opacity: 0.6 },
    name: { flexShrink: 1, fontSize: touchType.ui, lineHeight: leading(touchType.ui, 1.4), fontWeight: "600", color: colors.text },
    count: { fontSize: layout.phoneRowSub, lineHeight: leading(layout.phoneRowSub, 1.5), color: colors.muted },
    failed: { color: colors.muted, paddingHorizontal: space.x4, paddingBottom: space.x2 },
  });

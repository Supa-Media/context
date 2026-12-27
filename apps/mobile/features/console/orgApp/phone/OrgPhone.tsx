/**
 * The Organization app on a phone (Dev approved the mock on 2026-12-27): the same chart and office as a computer's,
 * under the Work tab's own top. The list that stands beside them there is a page here, opened by the team's name, and
 * so is whatever is opened from the chart; each slides in over the chart, which stays where it was left.
 */
import { useRef, type ReactNode } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { Text } from "../../../design/components/Text";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { layout, leading, space, touchType } from "../../../design/tokens";
import { useKeepsFocus } from "../../../design/useKeepsFocus";
import { useEscape } from "../../agentMail/data/useEscape";
import { usePhoneWorkPage } from "../../phoneShell/PhoneShellContext";
import { PhoneWorkTop } from "../../phoneShell/PhoneWorkTop";
import { PushedPage } from "../../phoneShell/PushedPage";
import { OrgSide } from "../OrgSide";
import { teamLine, teamWords, useOrg } from "../orgUi";
import { OrgPanel } from "../panel/OrgPanel";
import { counted, standingOf } from "../readingWords";
import { COUNT_FITS, PublishFailed, Waiting, type OrgBarProps } from "../Waiting";

export function OrgPhone({ bar, children }: { bar: OrgBarProps; children: ReactNode }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const back = ui.open !== null ? ui.back : ui.listing ? () => ui.setListing(false) : null;
  const add = (what: "seat" | "area") => () => ui.setAsking({ what, parent: null });
  // What is open over the list hears its own Escape, and so does the list's search.
  useEscape(() => (ui.listing && ui.open === null ? (ui.setListing(false), true) : false));
  usePhoneWorkPage(true, { back, news: ui.canEdit ? { position: add("seat"), area: add("area") } : {} });
  return (
    // Two, one in the other: what was found in the list is still there on the way back from it.
    <PushedPage over={ui.open !== null ? <OrgPanel /> : null} onBack={ui.back}>
      <PushedPage over={ui.listing ? <OrgSide /> : null} onBack={() => ui.setListing(false)}>
        <View style={styles.page}>
          <PhoneWorkTop />
          <TeamRow {...bar} />
          <View style={styles.view}>{children}</View>
        </View>
      </PushedPage>
    </PushedPage>
  );
}

/** Whose team is drawn, and Chart or Office; while changes wait, Undo and Publish stand in place of those two. */
function TeamRow(props: OrgBarProps) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const waiting = ui.edits.length > 0;
  const room = useWindowDimensions().width >= COUNT_FITS;
  // To Undo while changes wait, and otherwise to the team's name, which always stands here.
  const ends = useRef<View | null>(null);
  useKeepsFocus(ends, `${ui.edits.length} ${props.publishing.busy} ${ui.open?.id ?? ""} ${ui.asking === null}`);
  const line = teamLine(ui, (reading) => standingOf(reading) === "good");
  return (
    <View style={styles.rows}>
      <View ref={waiting ? null : ends} style={styles.row} testID="org-bar">
        <Pressable onPress={() => ui.setListing(true)} accessibilityRole="button" accessibilityLabel={`${teamWords(ui)}, ${line}. Teams and what the chart shows`} style={({ pressed }) => [styles.team, pressed && styles.pressed]} testID="org-teams">
          <Text numberOfLines={1} style={styles.name}>{teamWords(ui)}</Text>
          <Icon name="chevronDown" size={16} color={styles.count.color} />
          {ui.everyone && !waiting && room ? <Text numberOfLines={1} style={styles.count}>{counted(ui.inTeam.size, "position")}</Text> : null}
        </Pressable>
        {waiting ? (
          <View ref={ends} style={styles.ends}>
            <Waiting {...props} said={room} />
          </View>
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
    // It gives way before the name does.
    count: { flexShrink: 1000, fontSize: layout.phoneRowSub, lineHeight: leading(layout.phoneRowSub, 1.5), color: colors.muted },
    ends: { flexShrink: 0 },
    failed: { color: colors.muted, paddingHorizontal: space.x4, paddingBottom: space.x2 },
  });

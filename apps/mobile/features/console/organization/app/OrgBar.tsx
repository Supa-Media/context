import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { measureAnchor } from "../../../design/components/menuAnchor";
import { Text } from "../../../design/components/Text";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { leading, pointerType, space } from "../../../design/tokens";
import { useHoverTitle } from "../../../design/useHoverTitle";
import { useKeepsFocus } from "../../../design/useKeepsFocus";
import { teamLine, teamWords, useOrg } from "./orgUi";
import { standingOf } from "./readingWords";
import { PublishFailed, Waiting, type OrgBarProps } from "./Waiting";

/** With changes waiting beside an open panel: too narrow for Chart and Office, and then for the team's name. */
const NO_SWITCH = 520;
const NO_TITLE = 340;

/**
 * The app's bar: whose team is drawn and how it stands, Chart or Office, and Add. While changes wait it is where they
 * are undone and published. A phone has its own (`phone/OrgPhone.tsx`).
 */
export function OrgBar(props: OrgBarProps) {
  const { publishing, areasFailed } = props;
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const add = useRef<View | null>(null);
  const waiting = ui.edits.length;
  const [wide, setWide] = useState(Infinity);
  const title = useRef<View | null>(null);
  const line = areasFailed ? "The areas could not be read just now" : teamLine(ui, (reading) => standingOf(reading) === "good");
  useHoverTitle(title, `${teamWords(ui)}, ${line}`);
  // Add, Undo and Publish take each other's place, and a panel closes with what it was about.
  const ends = useRef<View | null>(null);
  useKeepsFocus(ends, `${waiting} ${publishing.busy} ${ui.open?.id ?? ""} ${ui.asking === null}`);
  return (
    <View>
      <View style={styles.bar} onLayout={(event) => setWide(event.nativeEvent.layout.width)} testID="org-bar">
        {waiting > 0 && wide < NO_TITLE ? null : (
          <View ref={title} style={styles.title}>
            <Text numberOfLines={1} style={styles.name}>{teamWords(ui)}</Text>
            {waiting > 0 ? null : (
              <Text variant="paneSub" numberOfLines={1} style={styles.muted} testID="org-line">
                {line}
              </Text>
            )}
          </View>
        )}
        {waiting > 0 && wide < NO_SWITCH ? null : (
          <ViewSwitch
            options={[{ value: "chart", label: "Chart" }, { value: "office", label: "Office" }]}
            value={ui.view}
            onChange={ui.setView}
            label="Show the organization as"
            testID="org-app-view"
            optionTestID={(value) => `org-app-view-${value}`}
          />
        )}
        {/* While changes wait, Publish is the one button here; a card's own menu still adds. */}
        <View ref={ends} style={styles.ends}>
          {waiting > 0 ? (
            <Waiting {...props} />
          ) : ui.canEdit ? (
            <View ref={add} collapsable={false}>
              <Button label="Add" onPress={() => measureAnchor(add.current, (anchor) => ui.askMenu({ kind: "add" }, anchor))} testID="org-add" />
            </View>
          ) : null}
        </View>
      </View>
      <PublishFailed {...props} />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    bar: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: space.x4, paddingHorizontal: space.x5, borderBottomWidth: 1, borderBottomColor: colors.line },
    title: { flex: 1, minWidth: 96, flexDirection: "row", alignItems: "baseline", gap: space.x3 },
    name: { fontSize: pointerType.lede, lineHeight: leading(pointerType.lede, 1.4), fontWeight: "600", color: colors.text, flexShrink: 0, maxWidth: "100%" },
    muted: { color: colors.muted, flexShrink: 1 },
    ends: { flexDirection: "row", alignItems: "center", gap: space.x4, flexShrink: 0 },
  });

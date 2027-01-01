import { useRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { CheckBox } from "../../../../design/components/CheckBox";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { layout, leading, radii, space, touchType } from "../../../../design/tokens";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import { useStillOrg } from "../chart/still";
import type { OrgShow } from "../orgUi";
import { SideHead } from "./SideRow";

const BOXES: readonly { readonly key: keyof OrgShow; readonly says: string; /** Only about another box, so off with it. */ readonly within?: "areas" | "projects" }[] = [
  { key: "holders", says: "Who holds it" },
  { key: "waiting", says: "What’s waiting" },
  { key: "projects", says: "Projects" },
  { key: "titles", says: "Project names", within: "projects" },
  { key: "areas", says: "Areas" },
  { key: "numbers", says: "Numbers", within: "areas" },
  { key: "every", says: "Every metric", within: "areas" },
  { key: "unheld", says: "People without an area" },
];

/** Why a box can't be pressed, for the pointer that rests on it. */
function Why({ says, children }: { says: string | null; children: ReactNode }) {
  const box = useRef<View | null>(null);
  useHoverTitle(box, says);
  return <View ref={box}>{children}</View>;
}

/** The boxes about areas, left out while Areas is off. */
const OF_AREAS: ReadonlySet<keyof OrgShow> = new Set(["areas", "numbers", "every", "unheld"]);

/** How much each card of the chart says. With the areas off, their numbers go too, and everybody is shown: no card has an area then. */
export function ShowOnChart() {
  const ui = useStillOrg();
  const styles = useThemedStyles(makeStyles);
  const { show, compact } = ui;
  return (
    <>
      <SideHead>Show on the chart</SideHead>
      {BOXES.filter(({ key }) => ui.areasOn !== false || !OF_AREAS.has(key)).map(({ key, says, within }) => {
        const off = within !== undefined ? !show[within] : key === "unheld" && (!show.areas || show.projects);
        const on = off ? key === "unheld" : show[key];
        const why = !off ? null : within === "projects" ? "Turn on Projects first" : within === "areas" ? "Turn on Areas first" : show.projects ? "Everybody is shown while Projects is on" : "Everybody is shown while Areas is off";
        return (
          <Why key={key} says={why}>
            <PressRow
              role="checkbox"
              ariaChecked={on}
              disabled={off}
              accessibilityLabel={why === null ? says : `${says}. ${why}`}
              onPress={() => ui.toggleShow(key)}
              style={[styles.row, within !== undefined && styles.within, compact && styles.touch, off && styles.off]}
              hoverStyle={off ? undefined : styles.hover}
              radius={radii.control}
              testID={`org-show-${key}`}
            >
              <CheckBox on={on} />
              <Text variant="rowTitle" style={compact && styles.words}>{says}</Text>
            </PressRow>
          </Why>
        );
      })}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 32, paddingHorizontal: space.x2, borderRadius: radii.control },
    within: { paddingLeft: space.x8 },
    touch: { minHeight: layout.minTouchTarget },
    off: { opacity: 0.45 },
    hover: { backgroundColor: colors.rowSelected },
    words: { fontSize: touchType.ui, lineHeight: leading(touchType.ui, 1.4) },
  });

import { useState } from "react";
import { View, useWindowDimensions } from "react-native";
import { densityFor } from "../app/frame";
import { SheetView } from "../console/files/sheet/SheetView";
import { useColors } from "../design/theme";

const SHEET = [
  "Name,Renews:date,Amount:usd,Paid:checkbox,Tags:multiselect,Link:link",
  "Netflix,2026-12-01,$15,true,Home,https://example.com",
  "Gym,2026-12-09,$40,false,\"Home, Travel\",",
  "Figma,2026-12-11,$12,true,Work,https://example.com/plan",
  "Storage unit,2026-12-20,$85,false,,",
  "",
].join("\n");

/**
 * A sheet on its own, for the column menu, the filter bar and the choice
 * cells. Invented values only; edits stay on the page.
 *
 * `/e2e-fixture?screen=sheet`
 */
export function SheetFixture() {
  const colors = useColors();
  const compact = densityFor(useWindowDimensions().width) === "compact";
  const [text, setText] = useState(SHEET);
  return (
    <View style={{ flex: 1, backgroundColor: colors.ground, padding: 16 }}>
      <SheetView path="subscriptions.csv" text={text} readOnly={false} compact={compact} people={["Nora", "Ada"]} onChangeText={setText} />
    </View>
  );
}

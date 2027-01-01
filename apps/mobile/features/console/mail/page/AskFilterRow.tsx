/**
 * The row of the mock's three inbox filters (`askFilters.ts`): words with the chosen one swiped with the highlighter, as the
 * Mail pills are (`InboxTabs.tsx`). Pressing the chosen one again clears it, so the full list is one tap back.
 */

import { StyleSheet, View } from "react-native";
import { SwipeChoice } from "../../../design/components/sketch/SwipeChoice";
import { space } from "../../../design/tokens";
import { useThemedStyles } from "../../../design/theme";
import { ASK_FILTERS, type AskFilter } from "./askFilters";

export function AskFilterRow({ filter, onFilter, testID = "mail-filters" }: { filter: AskFilter | null; onFilter: (next: AskFilter | null) => void; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.row} accessibilityRole="toolbar" aria-label="Filter mail" testID={testID}>
      {ASK_FILTERS.map((each) => (
        <SwipeChoice key={each.id} label={each.label} on={filter === each.id} onPress={() => onFilter(filter === each.id ? null : each.id)} testID={`${testID}-${each.id}`} />
      ))}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    row: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingHorizontal: space.x4, paddingTop: space.x3 },
  });

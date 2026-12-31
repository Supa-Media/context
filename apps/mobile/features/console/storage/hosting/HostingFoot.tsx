import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { TextLink } from "../../../design/components/TextLink";
import { space, pointerType as t } from "../../../design/tokens";
import { useCompactSettings } from "../../settings/rows/SettingsRow";

/** A page's way on and its way out: the solid button first, on the left, the words beside it (UI guide, section 3). */
export function HostingFoot({ children }: { children: ReactNode }) {
  return <View style={styles.foot}>{children}</View>;
}

/** The way out beside it: the size of a finger on a phone (UI guide, section 5). */
export function WayOut(props: { label: string; onPress: () => void; disabled?: boolean; testID?: string }) {
  return <TextLink {...props} style={useCompactSettings() ? styles.touch : undefined} />;
}

const styles = StyleSheet.create({
  foot: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x4 },
  touch: { fontSize: t.body, lineHeight: 20, paddingVertical: space.x3 },
});

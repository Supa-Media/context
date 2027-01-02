import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PhoneKey } from "@context/organization/host/shell";
import { layout, space } from "@context/sdk/screens";

/** The top of the list on a phone, where it is a page over the chart: under the phone's own clock, Back. */
export function PhoneBack({ onPress }: { onPress: () => void }) {
  const { top } = useSafeAreaInsets();
  return (
    <View style={[styles.top, { paddingTop: top, height: top + layout.phoneTopBar }]}>
      <PhoneKey icon="chevronLeft" label="Back" onPress={onPress} testID="org-back" />
    </View>
  );
}

const styles = StyleSheet.create({ top: { justifyContent: "center", paddingHorizontal: space.x4 } });

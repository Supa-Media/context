import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ViewSwitch } from "../../design/components/ViewSwitch";
import { usePillUp } from "../../meetings/components/pillRoom";
import { layout, space, touchType } from "../../design/tokens";
import { usePhoneShell } from "./PhoneShellContext";
import { PhoneKey } from "./PhoneKeys";
import { PhoneTopSearch } from "./phoneTop";
import type { WorkPlace } from "./usePhoneWork";

/** Projects or Organization: the title of a page of the Work tab and the way to the other one. */
function WorkSwitch() {
  const work = usePhoneShell()?.work;
  // A meeting recording has its pill between the switch and Search.
  const labelSize = usePillUp() ? touchType.body : touchType.h3;
  if (work === undefined) return null;
  const options = [
    ...(work.projects === null ? [] : [{ value: "projects" as const, label: "Projects" }]),
    ...(work.org === null ? [] : [{ value: "org" as const, label: "Organization" }]),
  ];
  const go = (to: WorkPlace) => (to === work.at ? undefined : work[to]?.());
  return <ViewSwitch options={options} value={work.at} onChange={go} label="Work" minOptionHeight={layout.minTouchTarget} labelSize={labelSize} testID="phone-work" />;
}

/** The top left over Projects: the switch, or Back from a project opened there. */
export function PhoneWorkLead() {
  const back = usePhoneShell()?.workPage?.back ?? null;
  return <View style={styles.lead}>{back === null ? <WorkSwitch /> : <PhoneKey icon="chevronLeft" label="Back" onPress={back} testID="phone-back" />}</View>;
}

/** The same bar for a page that draws its own top, the Organization app: the switch, and Search. */
export function PhoneWorkTop() {
  const shell = usePhoneShell();
  const { top } = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: top }}>
      {shell === null ? null : (
        <View style={styles.top}>
          <WorkSwitch />
          <PhoneTopSearch onSearch={shell.search} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // The console's bar begins 12 in; the phone's own edge is 16.
  lead: { marginLeft: space.x4 - space.x3 },
  top: { height: layout.phoneTopBar, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.x4 },
});

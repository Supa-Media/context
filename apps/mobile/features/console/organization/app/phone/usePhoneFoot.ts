import { useSafeAreaInsets } from "react-native-safe-area-context";
import { layout, space } from "../../../../design/tokens";
import { barGapFor } from "../../../phoneShell/barRoom";
import { usePhoneShell } from "../../../phoneShell/PhoneShellContext";

/** How far off the bottom of a phone's screen the chart and the office end: clear of the bar of tabs, which floats over them. */
export function usePhoneFoot(): number {
  const { bottom } = useSafeAreaInsets();
  const bar = barGapFor(bottom);
  return usePhoneShell() === null ? bar : bar + layout.phoneTabBar + space.x3;
}

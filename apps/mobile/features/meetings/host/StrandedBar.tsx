import { StyleSheet, View } from "react-native";
import { usePathname, useRouter } from "expo-router";

import { floatingStackBottom, useBottomChromeHeight } from "../../app/bottomChrome";
import { NotSavedNotice } from "../../console/plugins/bundledEverywhere";
import { layout } from "../../design/tokens";
import { meetingsApp } from "../meetingsApp";
import { meetingHref } from "../route";
import { useMeetingsAnswer } from "./useMeetingsAnswer";

/** Context's part of the notice that a meeting was not saved: its place above whatever stands at the foot of the page. */
export function StrandedBar({ bottomInset = 0 }: { bottomInset?: number }) {
  const chrome = useBottomChromeHeight();
  const router = useRouter();
  const pathname = usePathname();
  const first = useMeetingsAnswer((state) => state.unsaved()[0]?.id ?? null);
  const recording = useMeetingsAnswer((state) => state.live() !== null);
  if (first === null || recording || pathname === meetingHref(first)) return null;
  return (
    <View pointerEvents="box-none" style={[styles.slot, { bottom: floatingStackBottom(bottomInset, chrome) }]} testID="stranded-bar-slot">
      <NotSavedNotice app={meetingsApp} showing={null} onOpen={(id: string) => router.push(meetingHref(id))} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Centred round the notice, so the page on either side of it can still be pressed.
  slot: { position: "absolute", left: layout.bottomBarInset, right: layout.bottomBarInset, alignItems: "center", zIndex: 1 },
});

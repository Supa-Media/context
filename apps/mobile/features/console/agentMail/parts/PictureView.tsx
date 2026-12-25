/**
 * A picture from a message, full size over the page (Dev, 2026-12-25), as large as the window lets it and never past
 * its own size. The thread under it does not move. Close, Escape, or a press beside the picture goes back.
 */

import { useEffect, useState } from "react";
import { Image, Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ShellTitleBand } from "../../../app/ShellTitleBandView";
import { FocusReturn } from "../../../design/components/FocusReturn";
import { PageModal } from "../../../design/components/PageModal";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { CloseKey } from "./Bits";
import { useMailLook } from "./look";

export interface Size {
  width: number;
  height: number;
}

/** The picture at its own size, or as much smaller as `room` asks for. */
export function fitted(picture: Size, room: Size): Size {
  const by = Math.min(1, room.width / picture.width, room.height / picture.height);
  return { width: picture.width * by, height: picture.height * by };
}

export function PictureView({ url, name, size, onClose }: { url: string; name: string; /** Its own, or null where it could not be read. */ size: Size | null; onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const insets = useSafeAreaInsets();
  const [room, setRoom] = useState<Size | null>(null);
  useEffect(() => {
    if (Platform.OS !== "web") return;
    // The page under it closes its thread on this key; it goes only to the picture, which closes as the key comes up.
    const taken = (event: KeyboardEvent) => event.key === "Escape" && event.preventDefault();
    document.addEventListener("keydown", taken, true);
    return () => document.removeEventListener("keydown", taken, true);
  }, []);
  return (
    <PageModal name={name} touch={look.compact} onRequestClose={onClose}>
      <FocusReturn />
      <View style={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom }]} testID="agent-mail-picture-view">
        <ShellTitleBand color={colors.ground} />
        <View style={styles.bar}>
          <Text role="heading" aria-level={1} numberOfLines={1} style={[styles.name, { fontSize: look.row }]}>{name}</Text>
          <View>
            <CloseKey label="Close the picture" onPress={onClose} testID="agent-mail-picture-close" />
          </View>
        </View>
        <Pressable tabIndex={-1} onPress={onClose} style={[styles.stage, look.compact && styles.stageTouch]} testID="agent-mail-picture-beside">
          <View style={styles.room} onLayout={(event) => setRoom({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}>
            {room === null ? null : (
              // A press on the picture itself is not one beside it.
              <Pressable tabIndex={-1} onPress={() => {}} style={[styles.still, size === null ? room : fitted(size, room)]}>
                <Image source={{ uri: url }} accessibilityLabel={name} accessibilityIgnoresInvertColors resizeMode="contain" style={styles.fill} testID="agent-mail-picture-full" />
              </Pressable>
            )}
          </View>
        </Pressable>
      </View>
    </PageModal>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.ground },
    bar: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 56, paddingLeft: space.x6, paddingRight: space.x3 },
    name: { flex: 1, minWidth: 0, color: colors.text, fontWeight: "600" },
    stage: { flex: 1, minHeight: 0, paddingHorizontal: space.x6, paddingBottom: space.x6, cursor: "auto" },
    stageTouch: { paddingHorizontal: 0, paddingBottom: 0 },
    room: { flex: 1, minHeight: 0, alignItems: "center", justifyContent: "center" },
    still: { cursor: "auto" },
    fill: { width: "100%", height: "100%" },
  });

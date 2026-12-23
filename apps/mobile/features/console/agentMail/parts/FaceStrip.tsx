/** The first column dragged down to faces: Tex and Asks, a line, the chats, and the keys. Names are said on hover. */

import { useRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icon, type IconName } from "../../../design/components/Icon";
import { PressRow } from "../../../design/components/PressRow";
import { SketchBox } from "../../../design/components/sketch/SketchBox";
import { Text } from "../../../design/components/Text";
import { pointerType, radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { useHoverTitle } from "../../../design/useHoverTitle";
import { TexFace } from "./Faces";
import type { TexTile } from "./MailList";

const FACE = 40;

/** One face. `label` is all its name has: it is read out, and shown when the pointer rests on it. */
export function FaceTile({ label, on, waits = false, onPress, children, testID }: { label: string; on: boolean; waits?: boolean; onPress: () => void; children: ReactNode; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const box = useRef<View>(null);
  useHoverTitle(box, label);
  return (
    <View ref={box} style={styles.slot}>
      <PressRow accessibilityLabel={label} onPress={onPress} selected={on} radius={radii.card} style={styles.tile} hoverStyle={styles.hover} selectedStyle={styles.on} testID={testID}>
        {/* The waiting line, under the face where the list draws it under the name. */}
        <SketchBox look={waits ? "statusLine" : null} color={colors.warn} seed={`face:${testID}`} style={styles.face} testID={`${testID}-face`}>
          {children}
        </SketchBox>
      </PressRow>
    </View>
  );
}

export function FacePins({ tex, texOpen, onTex, asks, asksOpen, onAsks }: { tex: TexTile | null; texOpen: boolean; onTex: () => void; asks: number | null; asksOpen: boolean; onAsks: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.pins}>
      {tex === null ? null : (
        <FaceTile label={texWords(tex)} on={texOpen} waits={tex.waiting} onPress={onTex} testID="agent-mail-tex">
          <TexFace size={FACE} />
        </FaceTile>
      )}
      <FaceTile label={asksWords(asks)} on={asksOpen} onPress={onAsks} testID="agent-mail-asks">
        <View style={styles.count}>
          <Text style={styles.number}>{asks === null ? "" : asks}</Text>
        </View>
      </FaceTile>
    </View>
  );
}

export const texWords = (tex: TexTile) => (tex.waiting ? "Tex, waiting on you" : tex.working ? "Tex is working" : "Tex");
export const asksWords = (asks: number | null) => (asks === null ? "Asks" : `Asks, ${asks} waiting on you`);

export function FaceKeys({ onFind, onNew }: { onFind: () => void; onNew: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.keys}>
      <StripKey icon="search" label="Search" onPress={onFind} testID="agent-mail-find" />
      <StripKey icon="compose" label="New message" onPress={onNew} testID="agent-mail-new" />
    </View>
  );
}

export function StripKey({ icon, label, onPress, testID }: { icon: IconName; label: string; onPress: () => void; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const box = useRef<View>(null);
  useHoverTitle(box, label);
  return (
    <View ref={box}>
      <PressRow accessibilityLabel={label} onPress={onPress} radius={radii.control} style={styles.key} hoverStyle={styles.hover} testID={testID}>
        <Icon name={icon} size={16} color={colors.muted} />
      </PressRow>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    slot: { alignSelf: "center" },
    tile: { width: 52, height: 52, alignItems: "center", justifyContent: "center", borderRadius: radii.card },
    hover: { backgroundColor: colors.surface2 },
    on: { backgroundColor: colors.surface3 },
    face: { paddingBottom: 3 },
    pins: { gap: space.x1, paddingBottom: space.x2, marginBottom: space.x2, marginHorizontal: space.x2, borderBottomWidth: 1, borderBottomColor: colors.line },
    count: { width: FACE, height: FACE, alignItems: "center", justifyContent: "center", borderRadius: radii.pill, borderWidth: 1.5, borderColor: colors.text },
    number: { fontSize: pointerType.lede, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] },
    keys: { alignItems: "center", gap: 2, paddingVertical: space.x2, marginHorizontal: space.x2, borderTopWidth: 1, borderTopColor: colors.line },
    key: { width: 36, height: 32, alignItems: "center", justifyContent: "center", borderRadius: radii.control },
  });

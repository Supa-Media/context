/** The first column dragged down to faces: Tex and Asks, a line, the chats, and the keys. Names are said on hover. */

import { useRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icon, type IconName } from "../../../../design/components/Icon";
import { PickedName } from "../../../../design/components/PickedName";
import { PressRow } from "../../../../design/components/PressRow";
import { StatusIcon } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { pointerType, radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import type { FaceMark } from "../data/rowSays";
import { TexFace } from "./Faces";
import { useMailLook } from "./look";
import type { TexTile } from "./MailList";

export const FACE = 40;

/** One face. `label` is all its name has: it is read out, and shown when the pointer rests on it. */
export function FaceTile({ label, on, mark = null, onPress, children, testID }: { label: string; on: boolean; mark?: FaceMark | null; onPress: () => void; children: ReactNode; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const box = useRef<View>(null);
  useHoverTitle(box, label);
  return (
    <View ref={box} style={styles.slot}>
      <PressRow accessibilityLabel={label} onPress={onPress} selected={on} radius={radii.card} style={styles.tile} hoverStyle={styles.hover} selectedStyle={styles.on} testID={testID}>
        <View style={styles.face} testID={`${testID}-face`}>
          {children}
          <Mark mark={mark} testID={testID} />
        </View>
      </PressRow>
    </View>
  );
}

/** Why a face is marked, on its corner. */
function Mark({ mark, testID }: { mark: FaceMark | null; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  if (mark === null) return null;
  return (
    <View style={[styles.mark, look.compact && styles.markTouch]} testID={`${testID}-waits`}>
      {mark === "yours" ? <Icon name="reply" size={12} color={colors.text} /> : <StatusIcon tone="waiting" size={14} />}
    </View>
  );
}

export function FacePins({ tex, texOpen, onTex, asks, asksOpen, onAsks }: { tex: TexTile | null; texOpen: boolean; onTex: () => void; asks: number | null; asksOpen: boolean; onAsks: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.pins}>
      {tex === null ? null : (
        <FaceTile label={texWords(tex)} on={texOpen} mark={tex.waiting ? "yours" : null} onPress={onTex} testID="agent-mail-tex">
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

/** The first line of the list: Tex, and what needs the reader. */
export function TileRow({ children }: { children: ReactNode }) {
  return <View style={TILES.row}>{children}</View>;
}

/** One of them: a face over its name, both on one middle, which picking it does not move (Dev, 2026-12-25). */
export function Tile({ label, words, on, waits = false, onPress, children, testID }: { label: string; words: string; on: boolean; waits?: boolean; onPress: () => void; children: ReactNode; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <PressRow accessibilityLabel={label} onPress={onPress} selected={on} radius={radii.card} style={TILES.tile} hoverStyle={styles.hover} testID={testID}>
      <View>
        {children}
        <Mark mark={waits ? "yours" : null} testID={testID} />
      </View>
      <View style={TILES.name}>
        <PickedName on={on} seed={`pin:${words}`} whole centered>
          <Text numberOfLines={1} style={[styles.word, { fontSize: look.sub, lineHeight: 18 }, on && styles.openWord]}>{words}</Text>
        </PickedName>
        {/* The picked name is bold and so wider: its room is always kept, or the face over it would shift. */}
        <Text aria-hidden numberOfLines={1} style={[styles.word, styles.openWord, TILES.room, { fontSize: look.sub }]}>{words}</Text>
      </View>
    </PressRow>
  );
}

/** How many asks wait, in a ring the size of a face. */
export function AsksRing({ asks }: { asks: number | null }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.count}>
      <Text style={styles.number}>{asks === null ? "" : asks}</Text>
    </View>
  );
}

const TILES = StyleSheet.create({
  // Tex's face stands on the edge the rows' faces do.
  row: { flexDirection: "row", gap: space.x2, flexShrink: 0, paddingHorizontal: space.x2, paddingBottom: space.x2 },
  name: { alignItems: "center" },
  room: { height: 0, opacity: 0 },
  tile: { alignItems: "center", gap: space.x2, padding: space.x2, borderRadius: radii.card },
});

export const texWords = (tex: TexTile) => (tex.waiting ? "Tex, waiting on you" : tex.working ? "Tex is working" : "Tex");
export const asksWords = (asks: number | null) => (asks === null ? "Needs you" : `Needs you, ${asks} waiting on you`);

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
  const box = useRef<View>(null);
  useHoverTitle(box, label);
  return (
    <View ref={box}>
      <PressRow accessibilityLabel={label} onPress={onPress} radius={radii.control} style={styles.key} hoverStyle={styles.hover} testID={testID}>
        <Icon name={icon} size={16} />
      </PressRow>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    slot: { alignSelf: "center" },
    tile: { width: 52, height: 52, alignItems: "center", justifyContent: "center", borderRadius: radii.card },
    hover: { backgroundColor: colors.rowSelected },
    on: { backgroundColor: colors.rowSelected },
    face: {},
    mark: { position: "absolute", right: -5, bottom: -5, padding: 2, borderRadius: radii.pill, backgroundColor: colors.chromeSurface },
    markTouch: { backgroundColor: colors.noteSheet },
    pins: { gap: space.x1, paddingBottom: space.x2, marginBottom: space.x2, marginHorizontal: space.x2, borderBottomWidth: 1, borderBottomColor: colors.line },
    count: { width: FACE, height: FACE, alignItems: "center", justifyContent: "center", borderRadius: radii.pill, borderWidth: 1.5, borderColor: colors.text },
    number: { fontSize: pointerType.lede, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] },
    word: { flexShrink: 1, minWidth: 0, color: colors.text },
    // A short name in the highlighter is drawn whole: its box is measured from it.
    openWord: { fontWeight: "600", flexShrink: 0 },
    keys: { alignItems: "center", gap: 2, paddingVertical: space.x2, marginHorizontal: space.x2, borderTopWidth: 1, borderTopColor: colors.line },
    key: { width: 36, height: 32, alignItems: "center", justifyContent: "center", borderRadius: radii.control },
  });

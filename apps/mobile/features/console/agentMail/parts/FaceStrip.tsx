/** The first column dragged down to faces: Tex and Asks, a line, the chats, and the keys. Names are said on hover. */

import { useRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icon, type IconName } from "../../../design/components/Icon";
import { PickedName } from "../../../design/components/PickedName";
import { PressRow } from "../../../design/components/PressRow";
import { StatusIcon } from "../../../design/components/StatusWords";
import { Text } from "../../../design/components/Text";
import { pointerType, radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { useHoverTitle } from "../../../design/useHoverTitle";
import { Waiting } from "./Bits";
import type { Holds } from "./ChatActs";
import { TexFace } from "./Faces";
import { useMailLook } from "./look";
import type { TexTile } from "./MailList";

const FACE = 40;

/** One face. `label` is all its name has: it is read out, and shown when the pointer rests on it. */
export function FaceTile({ label, on, waits = false, onPress, children, testID }: { label: string; on: boolean; waits?: boolean; onPress: () => void; children: ReactNode; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const box = useRef<View>(null);
  useHoverTitle(box, label);
  return (
    <View ref={box} style={styles.slot}>
      <PressRow accessibilityLabel={label} onPress={onPress} selected={on} radius={radii.card} style={styles.tile} hoverStyle={styles.hover} selectedStyle={styles.on} testID={testID}>
        <View style={styles.face} testID={`${testID}-face`}>
          {children}
          {/* The waiting clock, on the face where the list draws it before the name. */}
          {waits ? (
            <View style={styles.waits} testID={`${testID}-waits`}>
              <StatusIcon tone="waiting" size={14} />
            </View>
          ) : null}
        </View>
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

/** The first line of the list: Tex, Asks, and what is pinned, four across. */
export function PinRow({ children, inside = false, close = false }: {
  children: ReactNode;
  /** In the list, which has the sides' room already. */
  inside?: boolean;
  /** Another line of pins comes next, at the top of the list. */
  close?: boolean;
}) {
  return <View style={[PIN_ROW.row, inside && PIN_ROW.inside, close && PIN_ROW.close]}>{children}</View>;
}

/** One of them: a face over a short name. `inside`: what is around it holds its place on the line. */
export function PinTile({ label, words, unread = null, bold = false, on, waits = false, holds, onPress, onIntent, inside = false, children, testID }: {
  label: string;
  words: string;
  unread?: string | null;
  bold?: boolean;
  on: boolean;
  waits?: boolean;
  holds?: Holds;
  onPress: () => void;
  onIntent?: () => void;
  inside?: boolean;
  children: ReactNode;
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const said = [styles.word, { fontSize: look.meta, lineHeight: look.compact ? 18 : 16 }, bold && styles.bold];
  return (
    <PressRow accessibilityLabel={label} onPress={onPress} onIntent={onIntent} onLongPress={holds?.onLongPress} delayLongPress={holds?.delayLongPress} selected={on} radius={radii.card} style={[PIN_ROW.tile, !inside && PLACE, look.compact && PIN_ROW.tileTouch, holds?.over === true && styles.on]} hoverStyle={styles.hover} testID={testID}>
      {children}
      <View style={PIN_ROW.words}>
        {waits ? (
          <Waiting words={words} size={look.meta} bold={inside} open={on} whole style={PIN_ROW.middle} />
        ) : (
          <PickedName on={on} seed={`pin:${words}`} whole>
            <Text numberOfLines={1} style={[said, on && styles.openWord]}>{words}</Text>
          </PickedName>
        )}
        {unread === null ? null : <Text style={[said, styles.bold, PIN_ROW.unread]} testID="agent-mail-unread">{unread}</Text>}
      </View>
    </PressRow>
  );
}

/** How many asks wait, in a ring the size of a face. */
export function AsksRing({ asks }: { asks: number | null }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <View style={[styles.count, { width: look.face, height: look.face }]}>
      <Text style={[styles.number, { fontSize: look.compact ? pointerType.lede : pointerType.meta }]}>{asks === null ? "" : asks}</Text>
    </View>
  );
}

/** A quarter of the line. */
export const PLACE = { flexGrow: 1, flexShrink: 1, flexBasis: 0, maxWidth: "25%", minWidth: 0 } as const;
const PIN_ROW = StyleSheet.create({
  row: { flexDirection: "row", gap: space.x1, flexShrink: 0, paddingHorizontal: space.x2, paddingBottom: space.x1 },
  inside: { paddingHorizontal: 0 },
  close: { paddingBottom: 0 },
  tile: { alignItems: "center", gap: 2, paddingTop: 5, paddingBottom: space.x1, paddingHorizontal: space.x1, borderRadius: radii.card },
  tileTouch: { paddingVertical: 6 },
  middle: { alignSelf: "center" },
  words: { flexDirection: "row", justifyContent: "center", gap: space.x1, maxWidth: "100%" },
  unread: { flexShrink: 0, fontVariant: ["tabular-nums"] },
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
    waits: { position: "absolute", right: -5, bottom: -5, padding: 2, borderRadius: radii.pill, backgroundColor: colors.pageSurface },
    pins: { gap: space.x1, paddingBottom: space.x2, marginBottom: space.x2, marginHorizontal: space.x2, borderBottomWidth: 1, borderBottomColor: colors.line },
    count: { width: FACE, height: FACE, alignItems: "center", justifyContent: "center", borderRadius: radii.pill, borderWidth: 1.5, borderColor: colors.text },
    number: { fontSize: pointerType.lede, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] },
    word: { flexShrink: 1, minWidth: 0, color: colors.text },
    bold: { fontWeight: "600" },
    // A short name in the highlighter is drawn whole: its box is measured from it.
    openWord: { fontWeight: "600", flexShrink: 0 },
    keys: { alignItems: "center", gap: 2, paddingVertical: space.x2, marginHorizontal: space.x2, borderTopWidth: 1, borderTopColor: colors.line },
    key: { width: 36, height: 32, alignItems: "center", justifyContent: "center", borderRadius: radii.control },
  });

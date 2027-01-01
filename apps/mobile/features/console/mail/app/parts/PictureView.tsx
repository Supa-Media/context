/**
 * The pictures of a conversation, one at a time and full size over the page (Dev, 2026-12-25). The thread under it does
 * not move. Close, Escape, the browser's Back or a press beside the picture goes back; the arrows go through them all.
 */

import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ShellTitleBand } from "../../../../app/ShellTitleBandView";
import { Button } from "../../../../design/components/Button";
import { FocusReturn } from "../../../../design/components/FocusReturn";
import { Icon } from "../../../../design/components/Icon";
import { Loading } from "../../../../design/components/Loading";
import { PageModal } from "../../../../design/components/PageModal";
import { useBrowserBack } from "../../../../design/components/PushedPage";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { CloseKey, DidNotLoad } from "./Bits";
import { useMailLook } from "./look";
import { canCopy, copyPicture, KEEP, keepPicture, NOT_KEPT } from "./pictureOut";
import { PictureStage, type StageKeys } from "./PictureStage";
import { readPicture, usePicture, type Kept, type Shown } from "./usePicture";

const SAID_MS = 2000;
const STEP = 1.5;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function PictureView({ pictures, kept, at, onAt, onClose }: { pictures: readonly Shown[]; kept: Kept; /** Which one shows. */ at: number; onAt: (at: number) => void; onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const insets = useSafeAreaInsets();
  const shown = pictures[at]!;
  const { read, failed, retry } = usePicture(shown, kept);
  const [said, setSaid] = useState<{ key: string; words: string } | null>(null);
  const keys = useRef<StageKeys>(null);
  const [larger, setLarger] = useState(false);
  const step = (by: number) => {
    if (by === 0 || pictures[at + by] === undefined) return false;
    onAt(at + by);
    return true;
  };
  useBrowserBack(onClose);
  // The ones beside it are read ahead, so a step draws at once.
  useEffect(() => {
    for (const by of [1, -1]) if (pictures[at + by] !== undefined) void readPicture(pictures[at + by]!, kept);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each picture shown.
  }, [shown.key]);
  useEffect(() => {
    if (said === null) return;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const press = useRef<(key: string) => boolean>(() => false);
  press.current = (key) => {
    // Fitted, the side arrows go through the pictures; on a larger one all four move about it.
    const way = ARROWS[key];
    if (way !== undefined) return keys.current?.move(...way) || step(way[0]), true;
    if (key === "+" || key === "=" || key === "-") return keys.current?.by(key === "-" ? 1 / STEP : STEP), true;
    if (key === "0") return keys.current?.fit(), true;
    // The page under it closes its thread on Escape; here it goes to the picture, which closes as the key comes up.
    return key === "Escape";
  };
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const down = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (press.current(event.key)) event.preventDefault();
    };
    document.addEventListener("keydown", down, true);
    return () => document.removeEventListener("keydown", down, true);
  }, []);
  const out = async (what: "copy" | "keep") => {
    if (read === null) return;
    const did = await (what === "copy" ? copyPicture(read.held) : keepPicture(read.held, shown.name));
    if (what === "copy" || !did) setSaid({ key: shown.key, words: did ? "Copied" : what === "copy" ? "Didn’t copy" : NOT_KEPT });
  };
  const many = pictures.length > 1;
  const words = said?.key === shown.key ? said.words : null;
  const size = look.compact ? "lg" : "sm";
  const arrow = (by: -1 | 1) => (
    <Button kind="icon" size={look.compact ? "lg" : "md"} label={by < 0 ? "Previous picture" : "Next picture"} disabled={pictures[at + by] === undefined} onPress={() => void step(by)} icon={({ color }) => <Icon name={by < 0 ? "chevronLeft" : "chevronRight"} size={20} color={color} />} style={styles.key} testID={by < 0 ? "agent-mail-picture-before" : "agent-mail-picture-after"} />
  );
  const count = <Text role="status" style={[styles.count, { fontSize: look.sub }]} testID="agent-mail-picture-count">{`${at + 1} of ${pictures.length}`}</Text>;
  const actions = (
    <>
      {canCopy() ? <Button kind="quiet" size={size} label="Copy" disabled={read === null} onPress={() => void out("copy")} style={styles.key} testID="agent-mail-picture-copy" /> : null}
      <Button kind="quiet" size={size} label={KEEP} disabled={read === null} onPress={() => void out("keep")} style={styles.key} testID="agent-mail-picture-keep" />
    </>
  );
  return (
    <PageModal name="Picture" touch={look.compact} onRequestClose={onClose}>
      <FocusReturn />
      <View style={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom }]} testID="agent-mail-picture-view">
        <ShellTitleBand color={colors.ground} />
        <View style={[styles.bar, look.compact && styles.barTouch]}>
          {/* The picture itself is read out by this name. */}
          <Text aria-hidden numberOfLines={1} style={[styles.name, { fontSize: look.row }]}>{shown.name}</Text>
          {many && !look.compact ? count : null}
          <View style={styles.grow} />
          <Text role="status" style={[styles.count, { fontSize: look.sub }]} testID="agent-mail-picture-said">{words ?? ""}</Text>
          {look.compact ? null : actions}
          {/* Fingers and a click do this too; the key is for whoever has neither, or did not know. */}
          <Button kind="icon" size={look.compact ? "lg" : "md"} label={larger ? "Fit the picture" : "Zoom in"} disabled={read === null} onPress={() => keys.current?.press()} icon={({ color }) => <Icon name={larger ? "minus" : "plus"} size={20} color={color} />} style={styles.key} testID="agent-mail-picture-zoom" />
          <View>
            <CloseKey label="Close the picture" onPress={onClose} testID="agent-mail-picture-close" />
          </View>
        </View>
        <View style={styles.middle}>
          {many && !look.compact ? <View style={styles.side}>{arrow(-1)}</View> : null}
          <View style={[styles.stage, !look.compact && (many ? styles.stageMany : styles.stageOne)]}>
            {failed ? <DidNotLoad place="pane" what="This picture" retry={retry} /> : read === null ? <Loading words="Loading" place="pane" /> : <PictureStage key={shown.key} read={read} name={shown.name} onStep={step} onAway={onClose} onLarger={setLarger} keys={keys} />}
          </View>
          {many && !look.compact ? <View style={styles.side}>{arrow(1)}</View> : null}
        </View>
        {look.compact ? (
          <View style={styles.foot}>
            {many ? (
              <View style={styles.steps}>
                {arrow(-1)}
                {count}
                {arrow(1)}
              </View>
            ) : null}
            <View style={styles.steps}>{actions}</View>
          </View>
        ) : null}
      </View>
    </PageModal>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.ground },
    bar: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 56, paddingLeft: space.x6, paddingRight: space.x3 },
    barTouch: { gap: space.x2, paddingLeft: space.x4, paddingRight: space.x1 },
    name: { flexShrink: 1, minWidth: 0, color: colors.text, fontWeight: "600" },
    count: { flexShrink: 0, color: colors.muted, fontVariant: ["tabular-nums"] },
    grow: { flexGrow: 1 },
    key: { alignSelf: "center" },
    middle: { flex: 1, minHeight: 0, flexDirection: "row" },
    side: { width: 64, alignItems: "center", justifyContent: "center" },
    stage: { flex: 1, minWidth: 0, minHeight: 0 },
    stageOne: { paddingHorizontal: space.x6, paddingBottom: space.x6 },
    stageMany: { paddingBottom: space.x6 },
    foot: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.x2, minHeight: 56, paddingLeft: space.x1, paddingRight: space.x4, paddingVertical: space.x1 },
    steps: { flexDirection: "row", alignItems: "center", gap: space.x2 },
  });

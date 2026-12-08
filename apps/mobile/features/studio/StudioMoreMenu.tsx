import { useState } from "react";
import { StyleSheet } from "react-native";
import type { CastPaceName } from "@context/shared";
import { Icon } from "../design/components/Icon";
import { Menu } from "../design/components/Menu";
import { PressRow } from "../design/components/PressRow";
import { radii } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import type { StudioFrameId } from "./studioFrames";
import { studioMoreChoice, studioMoreItems, type StudioMoreId } from "./studioMore";

/**
 * The narrow header's "more" button and its menu: the app's own `Menu` (a
 * sheet on a phone), opened from a button drawn like the frame switch's.
 * `studioMore.ts` says what it offers.
 */
export function StudioMoreMenu({
  frameId,
  pace,
  soundsOpen,
  onFrame,
  onPace,
  onSounds,
}: {
  frameId: StudioFrameId;
  pace: CastPaceName;
  soundsOpen: boolean;
  onFrame: (id: StudioFrameId) => void;
  onPace: (pace: CastPaceName) => void;
  onSounds: () => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const select = (id: StudioMoreId) => {
    const choice = studioMoreChoice(id);
    if (choice?.kind === "sounds") onSounds();
    else if (choice?.kind === "frame") onFrame(choice.frame);
    else if (choice?.kind === "pace") onPace(choice.pace);
  };
  return (
    <>
      <PressRow
        accessibilityLabel="Frame, pace and sounds"
        ariaHasPopup="menu"
        ariaExpanded={anchor !== null}
        onPress={(event) =>
          setAnchor({
            x: event.nativeEvent.pageX ?? 0,
            y: event.nativeEvent.pageY ?? 0,
          })
        }
        radius={radii.lg}
        style={[styles.button, anchor !== null || soundsOpen ? styles.on : null]}
        hoverStyle={styles.on}
        // 38 drawn like the frame buttons beside it; the target is 44.
        hitSlop={3}
        testID="studio-more"
      >
        <Icon name="more" size={18} color={anchor !== null || soundsOpen ? colors.text : colors.muted} />
      </PressRow>
      {anchor !== null ? (
        <Menu<StudioMoreId>
          anchor={anchor}
          title="Studio"
          items={studioMoreItems(frameId, pace, soundsOpen)}
          onSelect={select}
          onDismiss={() => setAnchor(null)}
        />
      ) : null}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The frame switch's own button, as a square: same height, fill and radius.
    button: {
      alignItems: "center",
      justifyContent: "center",
      width: 38,
      height: 38,
      borderRadius: radii.lg,
      backgroundColor: colors.chipFill,
    },
    on: { backgroundColor: colors.rowSelected },
  });

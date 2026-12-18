import { useState } from "react";
import type { CastPaceName } from "@context/shared";
import { Icon } from "../design/components/Icon";
import { Menu } from "../design/components/Menu";
import { anchorFromEvent } from "../design/components/menuAnchor";
import type { Anchor } from "../design/components/popoverPlacement";
import { Button } from "../design/components/Button";
import { useColors } from "../design/theme";
import type { StudioFrameId } from "./studioFrames";
import { studioMoreChoice, studioMoreItems, type StudioMoreId } from "./studioMore";

/**
 * The narrow header's "more" button and its menu: the app's own `Menu` (a
 * sheet on a phone), opened from the shared quiet icon button.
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
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const select = (id: StudioMoreId) => {
    const choice = studioMoreChoice(id);
    if (choice?.kind === "sounds") onSounds();
    else if (choice?.kind === "frame") onFrame(choice.frame);
    else if (choice?.kind === "pace") onPace(choice.pace);
  };
  return (
    <>
      {/* The quiet icon button the mock draws: no fill at rest, a tint on hover (UI guide, 3-components). */}
      <Button
        kind="icon"
        size="md"
        label="Frame, pace and sounds"
        hasPopup="menu"
        expanded={anchor !== null || soundsOpen}
        onPress={(event) => setAnchor(anchorFromEvent(event) ?? { x: 0, y: 0 })}
        icon={({ size, color }) => <Icon name="more" size={size} color={anchor !== null || soundsOpen ? colors.text : color} />}
        testID="studio-more"
      />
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

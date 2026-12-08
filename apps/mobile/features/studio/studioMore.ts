import { CAST_PACES, type CastPaceName } from "@context/shared";
import type { MenuItem } from "../console/files/menuItem";
import { STUDIO_FRAMES, studioFrame, type StudioFrameId } from "./studioFrames";

export const PACE_LABELS: Record<CastPaceName, string> = {
  slow: "Slow",
  lively: "Lively",
  fast: "Fast",
};

/**
 * Below this window width the studio's header cannot hold the frame switch,
 * the pace switch and Sounds beside its title and Record without piling them
 * on top of each other, so those three go into one "more" menu. Measured on
 * the fixture: the whole row still overlapped at 1,040 CSS pixels and fits at 1,100.
 */
export const HEADER_MIN_WINDOW = 1100;

export type StudioMoreId = `frame:${StudioFrameId}` | `pace:${CastPaceName}` | "frame" | "pace" | "sounds";

export type StudioMoreChoice = { kind: "frame"; frame: StudioFrameId } | { kind: "pace"; pace: CastPaceName } | { kind: "sounds" } | null;

/**
 * What the narrow header's menu offers: the frame and the pace, each a page
 * naming what is chosen now, and Sounds, checked while its panel is open.
 */
export function studioMoreItems(frameId: StudioFrameId, pace: CastPaceName, soundsOpen: boolean): MenuItem<StudioMoreId>[] {
  return [
    {
      id: "frame",
      label: "Frame",
      value: studioFrame(frameId).label,
      testID: "studio-more-frame",
      items: STUDIO_FRAMES.map((one) => ({
        id: `frame:${one.id}` as const,
        label: one.label,
        checked: one.id === frameId,
        testID: `studio-more-frame-${one.id}`,
      })),
    },
    {
      id: "pace",
      label: "Pace",
      value: PACE_LABELS[pace],
      testID: "studio-more-pace",
      items: CAST_PACES.map((one) => ({
        id: `pace:${one}` as const,
        label: PACE_LABELS[one],
        checked: one === pace,
        testID: `studio-more-pace-${one}`,
      })),
    },
    {
      id: "sounds",
      label: "Sounds",
      checked: soundsOpen,
      testID: "studio-more-sounds",
    },
  ];
}

/** What a chosen row does; a page's own row (`frame`, `pace`) does nothing. */
export function studioMoreChoice(id: StudioMoreId): StudioMoreChoice {
  if (id === "sounds") return { kind: "sounds" };
  if (id.startsWith("frame:")) {
    const frame = id.slice("frame:".length);
    return STUDIO_FRAMES.some((one) => one.id === frame) ? { kind: "frame", frame: frame as StudioFrameId } : null;
  }
  if (id.startsWith("pace:")) {
    const pace = id.slice("pace:".length);
    return (CAST_PACES as readonly string[]).includes(pace) ? { kind: "pace", pace: pace as CastPaceName } : null;
  }
  return null;
}

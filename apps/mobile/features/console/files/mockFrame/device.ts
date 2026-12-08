/**
 * The device a live mock is drawn on: Desktop (a 1440 by 900 viewport) or
 * Mobile (390 by 844, in a phone's bezel), and where that viewport goes on
 * the page (`docs/decisions/app-and-console/live-mocks.md`, "Devices").
 *
 * The frame is always laid out at the device's own size, in CSS pixels, and
 * scaled with a transform to fit the space it has: the note's column inline,
 * the window full screen. So a mock is the same page at any note width, the
 * reader sees it as a 1440-wide desktop or a 390-wide phone would draw it, and
 * a pin (a fraction of the device's viewport) lands on the same spot in the
 * note and full screen. Resizing and scaling an iframe never reloads it.
 *
 * A fence with `height=` and no device word (the meeting summaries' charts)
 * is `plain`: the old frame, the note's width at that height, no device and
 * no switch, on the white ground it was drawn for.
 *
 * Pure: the widget measures, this decides, the widget applies.
 */

export type MockDevice = "desktop" | "mobile";
export type MockMode = MockDevice | "plain";

export const DEVICES: Readonly<Record<MockDevice, { readonly width: number; readonly height: number; readonly label: string }>> = {
  desktop: { width: 1440, height: 900, label: "Desktop" },
  mobile: { width: 390, height: 844, label: "Mobile" },
};

/** The phone's bezel, around the 390 by 844 screen, in device pixels (scaled with it). */
export const BEZEL = 12;
/** Room around the phone, inline and full screen, in page pixels (not scaled). */
export const PHONE_MARGIN = 16;
/**
 * The tallest a phone's stage is drawn inline, before the window's own cap: a whole phone at 1:1 is taller than most
 * notes want. Full screen draws it at full size.
 */
export const INLINE_PHONE_MAX = 640;

/** A device word from a fence's info string or an embed's `|alias`, or null. */
export function deviceWord(words: string): MockDevice | null {
  for (const word of words.trim().toLowerCase().split(/[\s|]+/)) {
    if (word === "desktop" || word === "mobile") return word;
  }
  return null;
}

/**
 * The widest window that reads a mock on its phone: one too narrow to hold the phone, its bezel and its margin
 * (446px). There a 1440-wide Desktop would be drawn at about a quarter of its size, its words some 3px tall
 * (Design/UI defect N-B1, Dec 8 2026), so the reader gets the mock's own phone layout and Desktop is one tap away.
 */
export const PHONE_READER_MAX = DEVICES.mobile.width + BEZEL * 2 + PHONE_MARGIN * 2;

/**
 * How a mock is first drawn: its own word, else `plain` for a fixed `height=`, else Desktop; and on a phone
 * (`readerWidth`, the window's width, at most `PHONE_READER_MAX`) a Desktop mock opens on Mobile.
 */
export function initialMode(device: MockDevice | null | undefined, height: number | undefined, readerWidth?: number): MockMode {
  const own: MockMode = device === "desktop" || device === "mobile" ? device : height === undefined ? "desktop" : "plain";
  if (own === "desktop" && readerWidth !== undefined && readerWidth > 0 && readerWidth <= PHONE_READER_MAX) return "mobile";
  return own;
}

export interface DeviceLayout {
  /** The scale the device's viewport is drawn at. */
  readonly scale: number;
  /** The viewport's size in device (CSS) pixels: what the mock lays itself out in. */
  readonly width: number;
  readonly height: number;
  /** Where the scaled viewport's top-left corner sits in the stage, in page pixels. */
  readonly left: number;
  readonly top: number;
  /** The stage's height in page pixels: what the note reserves inline (full screen, the space given). */
  readonly stageHeight: number;
}

const round = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * Inline in the note, `width` pixels wide: Desktop fills the column at 16:10
 * (narrower, centred, when that would be taller than `capHeight`); Mobile is a
 * phone centred in it, as large as fits under `capHeight`.
 */
export function inlineLayout(device: MockDevice, width: number, capHeight: number): DeviceLayout {
  const size = DEVICES[device];
  const space = Math.max(1, width);
  if (device === "desktop") {
    const scale = round(Math.min(space / size.width, Math.max(160, capHeight) / size.height));
    return { scale, width: size.width, height: size.height, left: round(Math.max(0, (space - size.width * scale) / 2)), top: 0, stageHeight: Math.round(size.height * scale) };
  }
  const outerW = size.width + BEZEL * 2;
  const outerH = size.height + BEZEL * 2;
  const tall = Math.max(160, Math.min(INLINE_PHONE_MAX, capHeight) - PHONE_MARGIN * 2);
  const scale = round(Math.min(1, (space - PHONE_MARGIN * 2) / outerW, tall / outerH));
  const left = Math.max(0, (space - outerW * scale) / 2) + BEZEL * scale;
  return { scale, width: size.width, height: size.height, left: round(left), top: round(PHONE_MARGIN + BEZEL * scale), stageHeight: Math.round(outerH * scale + PHONE_MARGIN * 2) };
}

/**
 * Inline, the stage a phone needs and no wider: the phone and its margin, so the mock's box hugs it rather than
 * leaving the column's width empty on both sides. `column` is the room there is; `capHeight` the window's cap.
 */
export function inlinePhoneWidth(column: number, capHeight: number): number {
  const layout = inlineLayout("mobile", column, capHeight);
  return Math.min(Math.max(1, Math.floor(column)), Math.ceil((DEVICES.mobile.width + BEZEL * 2) * layout.scale + PHONE_MARGIN * 2));
}

/**
 * Full screen, in a stage `width` by `height`. Desktop fills it edge to edge:
 * 1440 wide, scaled to the window's width, and as tall as the window then
 * allows, so nothing is blank and nothing is cut off. While pinning
 * (`exact`), Desktop is exactly 1440 by 900 instead, as large as fits and
 * centred, because a pin is a fraction of that viewport. Mobile is the phone,
 * centred, never drawn larger than life.
 */
export function fullLayout(device: MockDevice, width: number, height: number, exact: boolean): DeviceLayout {
  const size = DEVICES[device];
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  if (device === "desktop") {
    if (!exact) {
      const scale = round(w / size.width);
      return { scale, width: size.width, height: Math.max(1, Math.round(h / scale)), left: 0, top: 0, stageHeight: h };
    }
    const scale = round(Math.min(w / size.width, h / size.height));
    return { scale, width: size.width, height: size.height, left: round((w - size.width * scale) / 2), top: round((h - size.height * scale) / 2), stageHeight: h };
  }
  const outerW = size.width + BEZEL * 2;
  const outerH = size.height + BEZEL * 2;
  const scale = round(Math.max(0.1, Math.min(1, (w - PHONE_MARGIN * 2) / outerW, (h - PHONE_MARGIN * 2) / outerH)));
  return {
    scale,
    width: size.width,
    height: size.height,
    left: round((w - outerW * scale) / 2 + BEZEL * scale),
    top: round((h - outerH * scale) / 2 + BEZEL * scale),
    stageHeight: h,
  };
}

/** Whether a pin made in `pinViewport` shows on a mock drawn as `mode`: a pin with none was made on Desktop. */
export function pinShows(pinViewport: MockDevice | undefined, mode: MockMode): boolean {
  return (pinViewport ?? "desktop") === (mode === "mobile" ? "mobile" : "desktop");
}

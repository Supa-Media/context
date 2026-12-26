/**
 * @jest-environment jsdom
 */

import { describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import {
  darkColors,
  darkGraphColors,
  darkShadows,
  lightColors,
  lightGraphColors,
  lightShadows,
} from "../features/design/tokens";
import { darkPhoneColors, lightPhoneColors } from "../features/design/tokens/phoneColors";
import {
  ThemeProvider,
  paletteFor,
  resolveScheme,
  useColors,
  useScheme,
  useThemedStyles,
} from "../features/design/theme";

/**
 * The theming contract.
 *
 * Three separate things are pinned here, because three separate things can
 * break silently:
 *
 *  1. **Key parity.** A token that exists in one palette and not the other is
 *     `undefined` at the call site, and `undefined` in a `backgroundColor` is
 *     not an error — it is a transparent view over whatever is behind it. The
 *     type system already refuses the mismatch (`lightColors: Colors`), but
 *     the type only sees what the file declares; a runtime assertion also
 *     covers a palette assembled by spread or by hand-editing.
 *  2. **Contrast.** The dark palette was signed off as a picture. The light one
 *     was designed against it, and the only thing keeping it honest is a
 *     measured ratio — "it looked fine in the screenshot" is how a 3:1 body
 *     text ships.
 *  3. **Which palette a component actually gets.** The hook is one line, and
 *     the way it fails is by resolving to the same palette in both schemes,
 *     which no render test that only ever runs in one scheme would notice.
 */

/* ------------------------------------------------------------------ *
 * WCAG contrast, computed here rather than imported.
 *
 * A test that shares its arithmetic with the code under test proves the two
 * agree, not that either is right. These are the formulas from WCAG 2.1
 * verbatim, typed out once.
 * ------------------------------------------------------------------ */

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function parseHex(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) throw new Error(`not a 6-digit hex colour: ${hex}`);
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Rounded to 2dp so a failure message reads like the number a designer quotes. */
function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return Math.round(ratio * 100) / 100;
}

describe("contrast helper", () => {
  test("agrees with the known anchors", () => {
    expect(contrast("#000000", "#FFFFFF")).toBe(21);
    expect(contrast("#FFFFFF", "#FFFFFF")).toBe(1);
    // The canonical WCAG worked example: #777777 on white is 4.48:1 — just
    // under AA, which is the whole reason the threshold is 4.5 and not "grey".
    expect(contrast("#777777", "#FFFFFF")).toBeCloseTo(4.48, 1);
  });
});

describe("palette key parity", () => {
  test("light and dark colours declare exactly the same tokens", () => {
    expect(Object.keys(lightColors).sort()).toEqual(Object.keys(darkColors).sort());
  });

  test("light and dark graph colours declare exactly the same kinds", () => {
    expect(Object.keys(lightGraphColors).sort()).toEqual(Object.keys(darkGraphColors).sort());
  });

  test("light and dark shadows declare exactly the same elevations", () => {
    expect(Object.keys(lightShadows).sort()).toEqual(Object.keys(darkShadows).sort());
  });

  /**
   * ONE EXCEPTION, NAMED — AND NAMING IT IS THE POINT.
   *
   * This test exists to catch the commonest way a palette goes wrong: a token
   * added to `darkColors`, copied into `lightColors` to make the types line
   * up, and never given a light value. It fires on *identity*, so a token that
   * is deliberately the same in both worlds looks exactly like that bug.
   *
   * The landing page's endpoint bar is deliberately the same in both. It is a
   * terminal-shaped object — the MCP address you copy into a client — and the
   * design canvas draws it in graphite on the paper board too; re-tinting it
   * would make it a slightly different paper, which is not a different kind of
   * thing. `tokens.ts` argues it at the tokens themselves.
   *
   * An allowlist rather than a weakened rule: every other token must still
   * differ, and adding a name here is a line in a diff somebody has to justify.
   * If this list grows past a handful, that is inversion policy and belongs in
   * `docs/decisions/` rather than in a test's exception list.
   */
  const INTENTIONALLY_FIXED = [
    "appSurface",
    "appInk",
    "appAccent",
    "appChip",
    "appChipHover",
    "appChrome",
    "appMuted",
    "appDim",
    "appBody",
    "appRowSelected",
    "appTeam",
    "appOk",
    "appLightRed",
    "appLightAmber",
    "appLightGreen",
    // The anonymous avatar is a picture the owner chose, not chrome: the same
    // silhouette in both worlds, like a person's photo would be.
    "anonymousGround",
    "anonymousFigure",
    // Paper on a blue track: the track changes with the theme, the knob does not need to.
    "switchKnob",
  ];

  test("no token was left as its dark value", () => {
    const unchanged = Object.keys(darkColors).filter(
      (key) =>
        !INTENTIONALLY_FIXED.includes(key) &&
        lightColors[key as keyof typeof lightColors] ===
          darkColors[key as keyof typeof darkColors],
    );
    expect(unchanged).toEqual([]);
  });

  test("and every allowed exception is actually fixed, not merely listed", () => {
    /*
      The allowlist's own guard. A name left in it after its token started
      differing is an exception protecting nothing, and — worse — a name
      *mistyped* into it silences nothing while looking as though it does.
      Both are caught by asking the list to be true.
    */
    for (const key of INTENTIONALLY_FIXED) {
      expect(Object.keys(darkColors)).toContain(key);
      expect(lightColors[key as keyof typeof lightColors]).toBe(
        darkColors[key as keyof typeof darkColors],
      );
    }
  });

  test("every token is a colour string in both palettes", () => {
    const looksLikeAColour = /^(#[0-9a-f]{6}|rgba?\([\d.,\s]+\))$/i;
    const bad = [
      ...Object.entries(lightColors).map(([k, v]) => [`light.${k}`, v] as const),
      ...Object.entries(darkColors).map(([k, v]) => [`dark.${k}`, v] as const),
    ].filter(([, value]) => !looksLikeAColour.test(value));
    expect(bad).toEqual([]);
  });
});

/* ------------------------------------------------------------------ *
 * Contrast.
 *
 * Every ratio below is against an opaque surface the token is actually drawn
 * on. The wash tokens are alpha over a surface, so a foreground measured
 * against the bare surface is the *pessimistic* reading for `ok`/`warn`/`crit`
 * — the wash always moves the ground towards the family's own hue, which can
 * only help.
 * ------------------------------------------------------------------ */

const AA = 4.5;
/** WCAG's threshold for non-text UI (a dot, a border, a focus ring). */
const AA_NON_TEXT = 3;

describe("the two inks found under 4.5 by a scan of every screen (Dev2, 2026-12-24)", () => {
  test("light's chrome grey reads on the note sheet and the beige beside it", () => {
    expect(contrast(lightColors.chromeMuted, lightColors.noteSheet)).toBeGreaterThanOrEqual(AA);
    expect(contrast(lightColors.chromeMuted, lightColors.surface2)).toBeGreaterThanOrEqual(AA);
  });

  test("dark's link blue reads on a dialog's card", () => {
    expect(contrast(darkColors.noteLink, "#262320")).toBeGreaterThanOrEqual(AA);
    expect(contrast(darkColors.noteLink, darkColors.noteSheet)).toBeGreaterThanOrEqual(AA);
  });
});

describe("light palette contrast", () => {
  const grounds = {
    ground: lightColors.ground,
    surface: lightColors.surface,
    surface2: lightColors.surface2,
    surface3: lightColors.surface3,
    well: lightColors.well,
    // The frame's two roles. Every word in the console is set on one of them.
    chromeSurface: lightColors.chromeSurface,
    pageSurface: lightColors.pageSurface,
  };

  test.each(Object.entries(grounds))("body text clears AA on %s", (_name, background) => {
    expect(contrast(lightColors.text, background)).toBeGreaterThanOrEqual(AA);
    expect(contrast(lightColors.text2, background)).toBeGreaterThanOrEqual(AA);
    expect(contrast(lightColors.muted, background)).toBeGreaterThanOrEqual(AA);
  });

  /**
   * The tokens that carry words. Each family's `*Text` member is the one that
   * is set as a `color`, which is why the family also has a bare member for
   * marks — a dot legible at 3:1 and a sentence legible at 4.5:1 are not the
   * same colour.
   */
  test.each([
    ["okText", lightColors.okText],
    ["warnText", lightColors.warnText],
    ["critText", lightColors.critText],
    ["accentText", lightColors.accentText],
    ["hintText", lightColors.hintText],
    ["hintStrong", lightColors.hintStrong],
    ["codeKey", lightColors.codeKey],
    ["sharedText", lightColors.sharedText],
  ])("%s clears AA on the surfaces it is drawn on", (_name, token) => {
    // All four, not just `surface` and `well`. A wash sits on whatever panel
    // it lands in, and `surface2`/`surface3` are exactly the raised tints a
    // menu row, a ghost button's fill and a selected row draw — which is
    // where these tokens most often carry their words.
    for (const background of [
      lightColors.surface,
      lightColors.surface2,
      lightColors.surface3,
      lightColors.well,
    ]) {
      expect(contrast(token, background)).toBeGreaterThanOrEqual(AA);
    }
  });

  /**
   * The tokens that never carry words.
   *
   * `accent` is in this list rather than the one above because every one of
   * its call sites is a border or a fill — a focus ring, a focused input's
   * edge, a checked tick, the active tab's underline, the bottom bar's
   * indicator. `accentText` is the family's text member and is held to AA
   * above. If `accent` ever does become a `color:`, it belongs in the other
   * list and needs a darker value to get there.
   */
  test.each([
    ["accent", lightColors.accent],
    ["ok", lightColors.ok],
    ["warn", lightColors.warn],
    ["crit", lightColors.crit],
    ["warm", lightColors.warm],
  ])("the %s mark clears the non-text threshold", (_name, token) => {
    for (const background of [lightColors.surface, lightColors.ground, lightColors.well]) {
      expect(contrast(token, background)).toBeGreaterThanOrEqual(AA_NON_TEXT);
    }
  });

  test("the CTA's ink is legible on the CTA's own fill", () => {
    expect(contrast(lightColors.ink, lightColors.white)).toBeGreaterThanOrEqual(AA);
  });

  test("the second hero line stays readable at hero size", () => {
    // `heroDim` is deliberately below AA — it is the dimmest thing in the
    // design and it is set at hero size, where AA is 3:1. It must not be
    // dimmer than the dark palette's own second line, which is the picture
    // that was signed off.
    expect(contrast(lightColors.heroDim, lightColors.ground)).toBeGreaterThanOrEqual(AA_NON_TEXT);
    expect(contrast(lightColors.heroDim, lightColors.ground)).toBeGreaterThanOrEqual(
      contrast(darkColors.heroDim, darkColors.ground),
    );
  });

  test("the text hierarchy descends", () => {
    const onSurface = (token: string) => contrast(token, lightColors.surface);
    expect(onSurface(lightColors.text)).toBeGreaterThan(onSurface(lightColors.text2));
    expect(onSurface(lightColors.text2)).toBeGreaterThan(onSurface(lightColors.muted));
    expect(onSurface(lightColors.muted)).toBeGreaterThan(onSurface(lightColors.heroDim));
  });
});

describe("dark palette contrast", () => {
  test("body text clears AA on the surfaces it is drawn on", () => {
    for (const background of [
      darkColors.ground,
      darkColors.surface,
      darkColors.well,
      darkColors.chromeSurface,
      darkColors.pageSurface,
    ]) {
      expect(contrast(darkColors.text, background)).toBeGreaterThanOrEqual(AA);
      expect(contrast(darkColors.text2, background)).toBeGreaterThanOrEqual(AA);
    }
  });

  test("the text hierarchy descends", () => {
    const onSurface = (token: string) => contrast(token, darkColors.surface);
    expect(onSurface(darkColors.text)).toBeGreaterThan(onSurface(darkColors.text2));
    expect(onSurface(darkColors.text2)).toBeGreaterThan(onSurface(darkColors.muted));
    expect(onSurface(darkColors.muted)).toBeGreaterThan(onSurface(darkColors.heroDim));
  });

  /**
   * The dark palette had no semantic-text coverage at all — only body text,
   * the hierarchy and `muted`. The light palette was held to AA on its `*Text`
   * members from the start because it was designed against a signed-off dark
   * one; the dark members were the signed-off picture and were never asked.
   * Now that both palettes are designed rather than inherited, both answer.
   */
  test.each([
    ["okText", darkColors.okText],
    ["warnText", darkColors.warnText],
    ["critText", darkColors.critText],
    ["accentText", darkColors.accentText],
    ["hintText", darkColors.hintText],
    ["hintStrong", darkColors.hintStrong],
    ["codeKey", darkColors.codeKey],
    ["sharedText", darkColors.sharedText],
  ])("%s clears AA on the dark surfaces it is drawn on", (_name, token) => {
    for (const background of [
      darkColors.surface,
      darkColors.surface2,
      darkColors.surface3,
      darkColors.well,
    ]) {
      expect(contrast(token, background)).toBeGreaterThanOrEqual(AA);
    }
  });

  /**
   * `muted` used to be the one known AA failure in this file: the signed-off
   * dark palette landed it at 4.26:1 on `surface`, and it was pinned rather
   * than fixed because the dark values were the mockup and moving them was a
   * redesign rather than a light-mode change.
   *
   * The redesign happened — Graphite and Paper — and the note left here for
   * whoever did it said to write down the number they were moving. It was
   * 4.26. It is now above AA on every surface `muted` is drawn on, so the
   * exception is retired and the token is held to the same threshold as the
   * rest. This assertion is the thing that stops it coming back.
   */
  test("muted clears AA on every dark surface, the old exception retired", () => {
    for (const background of [
      darkColors.ground,
      darkColors.surface,
      darkColors.surface2,
      darkColors.surface3,
      darkColors.well,
    ]) {
      expect(contrast(darkColors.muted, background)).toBeGreaterThanOrEqual(AA);
    }
  });

  /**
   * The palette's accents were, every one of them, a Tailwind default:
   * blue-500, emerald-400, amber-400, red-400, violet-500, and their light
   * counterparts blue-600, red-600 and violet-600. A palette assembled from a
   * framework's defaults looks like every other application assembled from
   * them, which was the single largest reason this app read as generic.
   *
   * They are easy to reintroduce one at a time and impossible to notice one at
   * a time, so they are named here. If a future palette genuinely wants one of
   * these values, deleting its line is a deliberate act with a reviewer.
   */
  test("no retired framework default has crept back into either palette", () => {
    const RETIRED = [
      "#3B82F6",
      "#2563EB",
      "#34D399",
      "#FBBF24",
      "#F87171",
      "#DC2626",
      "#8B5CF6",
      "#7C3AED",
    ];
    const used = [...Object.values(darkColors), ...Object.values(lightColors)].map((value) =>
      value.toUpperCase(),
    );
    expect(RETIRED.filter((value) => used.includes(value))).toEqual([]);
  });
});

/* ------------------------------------------------------------------ *
 * Resolution and the hooks.
 * ------------------------------------------------------------------ */

describe("resolveScheme", () => {
  test("an explicit choice wins over the system", () => {
    expect(resolveScheme("light", "dark")).toBe("light");
    expect(resolveScheme("dark", "light")).toBe("dark");
  });

  test("with no choice it follows the system", () => {
    expect(resolveScheme(null, "light")).toBe("light");
    expect(resolveScheme(null, "dark")).toBe("dark");
  });

  test("a system that will not say falls back to dark", () => {
    // Dark is the app's own ground: every screen paints it explicitly and it
    // is what shipped for the whole life of the app before this. A platform
    // that reports nothing should land there rather than on the newer half.
    expect(resolveScheme(null, null)).toBe("dark");
    expect(resolveScheme(null, undefined)).toBe("dark");
  });
});

/** The window's width as react-native-web reads it; jsdom's own is 0, a phone. */
function setWidth(width: number): void {
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  window.dispatchEvent(new Event("resize"));
}

// The palettes below are a pointer layout's; the phone's have their own block.
setWidth(1280);

function mount(node: ReactNode): () => void {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  return () => {
    act(() => {
      root.unmount();
    });
    host.remove();
  };
}

/** Renders `probe` inside a provider and hands back what the hook returned. */
function readHook<T>(scheme: "light" | "dark" | undefined, probe: () => T): T {
  let seen!: T;
  function Probe() {
    seen = probe();
    return null;
  }
  const unmount = mount(
    createElement(ThemeProvider, { scheme, children: createElement(Probe) }),
  );
  unmount();
  return seen;
}

describe("useColors", () => {
  test("hands back the light palette under a light provider", () => {
    expect(readHook("light", useColors)).toBe(lightColors);
  });

  test("hands back the dark palette under a dark provider", () => {
    expect(readHook("dark", useColors)).toBe(darkColors);
  });

  test("reports the scheme it resolved", () => {
    expect(readHook("light", useScheme)).toBe("light");
    expect(readHook("dark", useScheme)).toBe("dark");
  });

  test("works with no provider at all", () => {
    // Most of this suite mounts components on their own. A hook that threw
    // without a provider would turn every one of those into a crash, so the
    // fallback is part of the contract rather than a convenience.
    let seen: unknown;
    function Probe() {
      seen = useColors();
      return null;
    }
    const unmount = mount(createElement(Probe));
    unmount();
    expect([lightColors, darkColors]).toContain(seen);
  });
});

describe("useThemedStyles", () => {
  const makeStyles = (colors: { surface: string }) => ({
    panel: { backgroundColor: colors.surface },
  });

  test("builds the styles from the palette in force", () => {
    expect(readHook("light", () => useThemedStyles(makeStyles)).panel.backgroundColor).toBe(
      lightColors.surface,
    );
    expect(readHook("dark", () => useThemedStyles(makeStyles)).panel.backgroundColor).toBe(
      darkColors.surface,
    );
  });

  test("returns one stable object per scheme rather than a new one per render", () => {
    // Identity matters: these land in `style` props that `React.memo` and
    // react-native-web's style resolver both compare by reference.
    const first = readHook("dark", () => useThemedStyles(makeStyles));
    const second = readHook("dark", () => useThemedStyles(makeStyles));
    expect(first).toBe(second);

    const light = readHook("light", () => useThemedStyles(makeStyles));
    expect(light).not.toBe(first);
  });

  test("a factory that reads shadows gets the matching set", () => {
    const withShadow = (_c: unknown, shadows: { floating: string }) => ({
      bar: { boxShadow: shadows.floating },
    });
    expect(readHook("light", () => useThemedStyles(withShadow)).bar.boxShadow).toBe(
      lightShadows.floating,
    );
    expect(readHook("dark", () => useThemedStyles(withShadow)).bar.boxShadow).toBe(
      darkShadows.floating,
    );
  });
});

/**
 * The frame's two surfaces are a *pair*, and the relationship is the point.
 *
 * "The page is lighter than the chrome around it" is what lets the rail, the
 * explorer and the editor separate without a border between each pair — which
 * is what they used to need, all three being the same value. If the two ever
 * converge, the frame silently goes back to being one flat plane and only a
 * screenshot would show it.
 */
describe("the frame's surfaces", () => {
  function relLum(hex: string): number {
    const [r, g, b] = parseHex(hex).map(channel);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  // On paper the chrome is beige, darker than the page (Dev, 2026-12-22, reversing the Dec 9 mock's one flat
  // sheet); at night the page is the darkest ground and the chrome a step lighter (Dev2, Dec 10).
  test("in light, the chrome is beige, darker than the page", () => {
    expect(lightColors.chromeSurface).toBe("#F4F1EA");
    expect(relLum(lightColors.chromeSurface)).toBeLessThan(relLum(lightColors.pageSurface));
  });

  test("in light, the chrome's quiet words clear the text floor on the beige", () => {
    expect(contrast(lightColors.frameMuted, lightColors.chromeSurface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(lightColors.muted, lightColors.chromeSurface)).toBeGreaterThanOrEqual(4.5);
  });

  test("in dark, the page is the window's ground, darker than its chrome", () => {
    expect(darkColors.pageSurface).toBe(darkColors.ground);
    expect(relLum(darkColors.pageSurface)).toBeLessThan(relLum(darkColors.chromeSurface));
  });

  test.each([
    ["light", lightColors],
    ["dark", darkColors],
  ])("in %s, they are far enough apart to read as two planes", (_name, palette) => {
    // Not a WCAG threshold — this is two greys next to each other, where the
    // eye needs far less than text does. 1.04 is roughly the point at which a
    // large flat area stops looking like a rendering artefact.
    expect(contrast(palette.pageSurface, palette.chromeSurface)).toBeGreaterThan(1.04);
  });
});

/**
 * A card sits a step off the page, as the mock draws it (the approved mock, Dec 9): on paper that step is a
 * hairline on the page's own paper, at night a lighter ground, the chrome's. The phone draws the desktop palette.
 */
describe("one card per pointer layout", () => {
  test("in light (pointer), a card is the page's paper", () => {
    expect(lightColors.cardSurface).toBe(lightColors.pageSurface);
  });

  test("in dark (pointer), a card is the chrome's ground", () => {
    expect(darkColors.cardSurface).toBe(darkColors.chromeSurface);
  });
});

/**
 * A phone draws the desktop's palette (the owner's R15 pick, 2026-12-08): paper in
 * light, graphite in dark. `phoneColors.ts` re-exports `colors.ts`, so this
 * test is what stops a phone's colours drifting from the desktop's unnoticed.
 *
 * SABOTAGE: a phone palette with its own neutrals (the Apple Notes greys of
 * 2026-10-15) fails the first test.
 */
describe("the phone's palette", () => {
  test("a phone-width window draws the phone palettes, a wider one does not", () => {
    expect(paletteFor("dark", 390)).toBe("darkPhone");
    expect(paletteFor("light", 390)).toBe("lightPhone");
    expect(paletteFor("dark", 1280)).toBe("dark");
    expect(paletteFor("light", 1280)).toBe("light");
  });

  test.each([
    // The one difference: no beige chrome on a phone, which has no sidebar or rail beside its page.
    ["light", lightPhoneColors, { ...lightColors, chromeSurface: lightColors.pageSurface }],
    ["dark", darkPhoneColors, darkColors],
  ])("the %s phone palette is the desktop palette, token for token", (_name, phone, desktop) => {
    expect({ ...phone }).toEqual({ ...desktop });
  });

  test("useColors hands a phone the phone palette, and back when it widens", () => {
    setWidth(390);
    try {
      expect(readHook("dark", useColors)).toBe(darkPhoneColors);
      expect(readHook("light", useColors)).toBe(lightPhoneColors);
    } finally {
      setWidth(1280);
    }
    expect(readHook("dark", useColors)).toBe(darkColors);
  });

  test("has every token the palettes have", () => {
    expect(Object.keys(darkPhoneColors).sort()).toEqual(Object.keys(darkColors).sort());
    expect(Object.keys(lightPhoneColors).sort()).toEqual(Object.keys(lightColors).sort());
  });

  test("ink on ground clears the floor on the shared palette, and on each phone palette", () => {
    for (const [phone, desktop] of [
      [lightPhoneColors, lightColors],
      [darkPhoneColors, darkColors],
    ] as const) {
      // The measured ratio, rounded down to a whole number; never below AA's 4.5.
      const floor = Math.max(4.5, Math.floor(contrast(desktop.text, desktop.ground)));
      expect(contrast(desktop.text, desktop.ground)).toBeGreaterThanOrEqual(floor);
      expect(contrast(phone.text, phone.ground)).toBeGreaterThanOrEqual(floor);
    }
  });
});

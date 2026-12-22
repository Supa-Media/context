import { darkColors, lightColors, type Colors } from "./colors";

/**
 * THE PHONE'S PALETTES: THE DESKTOP'S OWN.
 *
 * Since the owner's R15 pick (2026-12-08), a phone uses the same paper (light) and
 * graphite (dark) palettes as the desktop, so `colors.ts` is the one place a
 * colour is decided. This replaces the Apple Notes contrast palettes of
 * 2026-10-15 and 2026-10-16, which swapped the neutrals for true black and
 * white grounds and the system greys.
 *
 * The phone-width variants are kept as exports so every importer keeps
 * working, and so the phone's palette can be changed here again if a phone
 * ever needs its own. Today they are the same objects' values, but for one:
 * light `chromeSurface`. The desktop's beige sets its sidebar, tab bar and
 * rail apart from the page (Dev, 2026-12-22); a phone has none of those beside
 * a page, so its lists stay on the page's paper.
 *
 * Contrast of ink on ground is asserted in `__tests__/theme.test.ts`, against
 * the shared palette.
 */
export const darkPhoneColors: Colors = { ...darkColors };

export const lightPhoneColors: Colors = { ...lightColors, chromeSurface: lightColors.pageSurface };

/**
 * The page frame's stand-in for `features/design/appearance.ts`: a sealed
 * frame has no storage, and a page is always drawn in the scheme the app
 * pins (`ThemeProvider scheme`), so the person's stored choice is never read.
 */
export type Appearance = "system" | "light" | "dark";
export function currentAppearance(): Appearance {
  return "system";
}
export function subscribeAppearance(): () => void {
  return () => {};
}

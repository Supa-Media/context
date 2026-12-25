import { ComponentSheet } from "../../features/kitSheet/ComponentSheetEntry";

/**
 * `/preview/kit` — the component sheet: every shared component in the theme
 * kit laid out by family, for design review (SUPA-337). A dev surface that
 * nothing in the app links to; the screen lives in `features/kitSheet`.
 */
export default function KitSheetRoute() {
  return <ComponentSheet />;
}

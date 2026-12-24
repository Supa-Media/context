/**
 * Which parts of the page move the Mac app's window.
 *
 * Electron reads this from the `-webkit-app-region` style beside each use. The Tauri app draws the page in WebKit,
 * which does not know that style, and Tauri reads this attribute instead (its own `drag.js`): `deep` makes everything
 * inside a handle but its buttons, links and fields, and `false` keeps a part of one out. A browser reads neither.
 */
export const WINDOW_HANDLE = { dataSet: { tauriDragRegion: "deep" } } as object;
export const NOT_A_HANDLE = { dataSet: { tauriDragRegion: "false" } } as object;

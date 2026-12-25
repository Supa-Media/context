/**
 * A part of the top bar that never moves the Mac app's window.
 *
 * Electron reads this from the `-webkit-app-region: no-drag` style beside each use. WebKit, which the Tauri app draws
 * the page in, drops that style as it parses it. The Tauri shell moves the window by the page's top edge instead, all
 * of it but the controls and whatever carries this attribute. A browser reads neither.
 */
export const NOT_A_HANDLE = { dataSet: { tauriDragRegion: "false" } } as object;

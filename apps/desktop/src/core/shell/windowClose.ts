/**
 * What the console window does when somebody closes it.
 *
 * Hidden, not destroyed: the page, its sign-in and everything it has loaded
 * stay as they were, so the Dock tile or the menu-bar icon brings the same
 * window back at once instead of loading the console from nothing. The
 * recorder never needed the window (`main/index.ts`, `window-all-closed`), so
 * this changes what a reopen costs and nothing about what keeps running.
 *
 * It really closes when the app is quitting. That includes an update being
 * installed, where Electron closes the windows before it says it is quitting,
 * which is why the updater says so itself first (`DesktopUpdater.install`).
 *
 * A full-screen window leaves full screen first: hidden as it is, macOS keeps
 * its empty Space on screen.
 */
export type CloseAnswer = "close" | "hide" | "leave-full-screen-then-hide";

export function closeAnswer(state: { quitting: boolean; fullScreen: boolean }): CloseAnswer {
  if (state.quitting) return "close";
  return state.fullScreen ? "leave-full-screen-then-hide" : "hide";
}

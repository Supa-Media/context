// Only ShellTitleBandView needs a platform. No privileged desktop APIs.
export {
  SHELL_TITLE_BAND_LEAD_PX,
  SHELL_TITLE_BAND_PX,
} from "@context/desktop-bridge";
export const getDesktopBridge = () =>
  window.contextLocalMac ? { shell: { platform: "macos" } } : null;

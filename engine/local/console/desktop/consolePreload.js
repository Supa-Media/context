// The local renderer needs only a signal to open the workspace automatically.
// No machine, capture, connection, or other privileged bridge is installed.
require("electron").contextBridge.exposeInMainWorld(
  "contextLocalDesktop",
  true,
);
require("electron").contextBridge.exposeInMainWorld(
  "contextLocalMac",
  process.platform === "darwin",
);

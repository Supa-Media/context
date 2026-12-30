const { app, session, dialog } = require("electron");
const { readFileSync } = require("node:fs");
const {
  createConsoleWindow,
} = require("../../../../apps/desktop/src/main/windows.ts");
const {
  installApplicationMenu,
} = require("../../../../apps/desktop/src/main/appMenu.ts");
const {
  SHELL_TITLE_BAND_PX,
} = require("../../../../packages/desktop-bridge/src/layout.ts");

const [, port, owner] = /^(\d+) ([a-f0-9]{64})$/.exec(readFileSync(0, "utf8"));
const url = new URL(`http://127.0.0.1:${port}/`).href;
app.setName("Context Local");
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("no-proxy-server");
app.on("window-all-closed", () => app.quit());

function openWindow() {
  installApplicationMenu();
  // The actual desktop console window uses this partition. The launcher
  // assigns a new temporary user-data directory before Electron starts.
  const partition = session.fromPartition("persist:console");
  partition.setSpellCheckerEnabled(false);
  partition.webRequest.onBeforeRequest((request, done) => {
    done({ cancel: !request.url.startsWith(url) });
  });
  partition.webRequest.onBeforeSendHeaders((request, done) => {
    const headers = request.requestHeaders;
    if (
      request.method === "POST" &&
      request.url.startsWith(url) &&
      request.webContentsId === win.webContents.id &&
      headers.Authorization === "Bearer desktop"
    ) {
      headers.Authorization = "Bearer " + owner;
    }
    done({ requestHeaders: headers });
  });
  const win = createConsoleWindow(url, __dirname);
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-prevent-unload", () => {
    dialog.showMessageBox(win, {
      message: "This edit is still unsaved.",
      detail: "Wait for the save or copy your text before closing.",
    });
  });
  wc.on("did-finish-load", async () => {
    if (process.platform === "darwin") {
      await wc.insertCSS(`
        #root::before {
          content: "Context · On this device";
          flex: 0 0 ${SHELL_TITLE_BAND_PX}px;
          line-height: ${SHELL_TITLE_BAND_PX}px;
          text-align: center;
          font-size: 13px;
          -webkit-app-region: drag;
        }
      `);
    }
    win.show();
  });
  wc.on("did-fail-load", (_event, _code, _reason, _address, mainFrame) => {
    if (mainFrame) {
      dialog.showErrorBox(
        "Context Local",
        "The offline workspace failed to load.",
      );
      app.exit(1);
    }
  });
}

app
  .whenReady()
  .then(openWindow)
  .catch(() => {
    dialog.showErrorBox(
      "Context Local",
      "The local desktop window could not start.",
    );
    app.exit(1);
  });

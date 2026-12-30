// Test entry only used by smoke.py with a disposable workspace.
const { app } = require("electron");
const assert = require("node:assert/strict");
setTimeout(() => app.exit(2), 60000);
app.once("browser-window-created", (_event, win) => {
  win.webContents.once("did-finish-load", async () => {
    try {
      assert.ok(app.getPath("userData").includes("context-offline-"));
      const result = await win.webContents.executeJavaScript(`(async () => {
        while (!document.querySelector(".console"))
          await new Promise(resolve => setTimeout(resolve, 50));
        if (window.desktop || window.require || window.process?.versions?.node ||
            document.querySelector(".bar") || !document.querySelector('[data-testid="aside-strip"]') || document.querySelector(".console").dataset.workspace !== "supa-local") return false;
        const response = await fetch("/execute", {
          method: "POST",
          headers: {"Content-Type":"application/json",Authorization:"Bearer desktop"},
          body: JSON.stringify({id:"supa-local", command:{
            op:"create",name:"Offline.md",kind:"note",markdown:"desktopfixture"
          }})
        });
        return response.ok;
      })()`);
      assert.equal(result, true);
      win.close();
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
require("../dist/desktop/main.js");

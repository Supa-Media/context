const se = Application("System Events");
const browsers = ["Safari","Google Chrome","Google Chrome Canary","Microsoft Edge","Brave Browser","Arc","Vivaldi","Orion"];
const out = [];
const procs = se.processes.whose({ backgroundOnly: false })();
let titleAttempts = 0;
let titleRefusals = 0;
let tabUrlRefusals = 0;
for (const proc of procs) {
  let app;
  try { app = proc.name(); } catch (e) { continue; }
  let frontmost = false;
  try { frontmost = proc.frontmost(); } catch (e) {}
  let titles = [];
  titleAttempts += 1;
  try { titles = proc.windows.name(); } catch (e) { titleRefusals += 1; }
  for (const title of titles) {
    if (title === null || title === undefined) continue;
    out.push({ app, title: String(title), focused: frontmost });
  }
  if (browsers.indexOf(app) !== -1) {
    try {
      const browser = Application(app);
      const windows = browser.windows();
      for (const w of windows) {
        let url = null, name = null;
        try { url = w.activeTab ? w.activeTab.url() : w.currentTab.url(); } catch (e) {
          try { url = w.currentTab.url(); } catch (e2) {}
        }
        try { name = w.name(); } catch (e) {}
        if (url) out.push({ app, title: String(name || ""), url: String(url), focused: frontmost });
      }
    } catch (e) { tabUrlRefusals += 1; }
  }
}
JSON.stringify({ windows: out, titleAttempts, titleRefusals, tabUrlRefusals });

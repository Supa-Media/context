/**
 * Leaves behind a profile the way the shipped app does, for the import to read.
 *
 * Same package name (which names both the data folder and the keychain entry),
 * same `persist:console` partition, same `safeStorage` calls, fake values.
 * Prints one JSON line. `CONTEXT_FIXTURE_HOLD=1` keeps it open until stdin
 * closes, which is how a test asks what a running old app looks like.
 */
const { app, BrowserWindow, protocol, safeStorage, session } = require("electron");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");

const ORIGIN = "https://console.example.test";
const US = "\u001f";
const offline = (kind, ...rest) => ["context.lc.offline", "v2", kind, ...rest].join(US);

const queue = (...writes) => JSON.stringify({ version: 1, workspaceId: "ws1", writes });

const ROWS = {
  __convexAuthJWT_ns: "fake-jwt",
  __convexAuthRefreshToken_ns: "fake-refresh",
  [offline("outbox", "ws1", "")]: queue({ path: "a.md", text: "unsent </script> \u2028 \"edit\"" }),
  [offline("draft", "ws1", "b.md")]: "héllo ✓ 日本",
  [offline("note", "team", "ws1", "c.md")]: "cached ".repeat(200),
};

/** What the saved console left behind when it was used with no network. */
const OFFLINE_ROWS = {
  __convexAuthJWT_ns: "not from here",
  [offline("outbox", "ws1", "")]: queue({ path: "a.md", text: "clashes" }, { path: "z.md", text: "queued offline" }),
  [offline("draft", "ws1", "offline.md")]: "typed with no network",
  [offline("draft", "ws1", "b.md")]: "an older draft",
  "context.lc.place": "not from here",
  "context.offline-page-only": "not from here",
};

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true } }]);

app.whenReady().then(async () => {
  const jar = session.fromPartition("persist:console");
  const page = () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
  jar.protocol.handle("https", page);
  jar.protocol.handle("app", page);
  const win = new BrowserWindow({ show: false, webPreferences: { partition: "persist:console" } });
  await win.loadURL("app://console/");
  await win.webContents.executeJavaScript(`
    for (const [k, v] of Object.entries(${JSON.stringify(OFFLINE_ROWS)})) localStorage.setItem(k, v);`);
  await win.loadURL(`${ORIGIN}/console`);
  await win.webContents.executeJavaScript(`
    localStorage.setItem("removed", "x"); localStorage.removeItem("removed");
    for (const [k, v] of Object.entries(${JSON.stringify(ROWS)})) localStorage.setItem(k, v);
    localStorage.setItem("context.lc.place", "old"); localStorage.setItem("context.lc.place", "new");`);
  // Past LevelDB's 4 MB write buffer, so the rows above move into a compressed
  // table, which is where a profile in daily use keeps them.
  if (process.env.CONTEXT_FIXTURE_COMPACT === "1") {
    await win.webContents.executeJavaScript(`
      for (let i = 0; i < 8; i += 1) localStorage.setItem("bulk", String(i).repeat(1_000_000));
      localStorage.removeItem("bulk");`);
  }
  const dir = app.getPath("userData");
  const encrypted = safeStorage.isEncryptionAvailable();
  if (encrypted) {
    writeFileSync(join(dir, "connection.enc"), safeStorage.encryptString('{"refreshToken":"fake-grant"}'));
  }
  jar.flushStorageData();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  console.log(JSON.stringify({ dir, encrypted }));
  if (process.env.CONTEXT_FIXTURE_HOLD === "1") {
    process.stdin.resume();
    await new Promise((resolve) => process.stdin.once("end", resolve));
  }
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});

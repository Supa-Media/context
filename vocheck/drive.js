// Writes down what VoiceOver says on each screen (SUPA-344). Made-up data only.
const fs = require("fs");
const { execFileSync } = require("child_process");
const [udid, tokenFile] = process.argv.slice(2);
const token = fs.readFileSync(tokenFile, "utf8").trim();
const out = "/tmp/out";
const log = [];
const say = (line) => { console.log(line); log.push(line); fs.writeFileSync(`${out}/transcript.txt`, log.join("\n") + "\n"); };
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
async function call(method, path, body) {
  const res = await fetch(`http://127.0.0.1:8740${path}`, { method, headers: { Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(280000) });
  const json = await res.json();
  if (!res.ok) throw new Error(`${path}: ${json.error?.code} ${String(json.error?.message).slice(0, 600)}`);
  return json;
}
const simctl = (...args) => execFileSync("xcrun", ["simctl", ...args], { encoding: "utf8" });
const bundleId = "lc.context.mobile";

async function record(name, max = 90) {
  say(`\n===== ${name}`);
  for (const [what, run] of [
    ["screenshot", async () => fs.writeFileSync(`${out}/${name}.jpg`, Buffer.from((await call("GET", "/screenshot?width=600")).jpeg, "base64"))],
    ["tree", async () => fs.writeFileSync(`${out}/${name}.tree.json`, JSON.stringify(await call("GET", "/tree"), null, 1))],
    ["walk", async () => { const walk = await call("POST", "/vo/walk", { from: "start", max }); say(JSON.stringify(walk, null, 1)); }],
  ]) {
    try { await run(); } catch (e) { say(`no ${what}: ${e.message}`); }
  }
}
async function open(query) {
  try { await call("POST", "/app/terminate", { bundleId }); } catch (e) { say(e.message); }
  if (query !== null) {
    // Opened by the link with VoiceOver off; VoiceOver is then turned on over that screen.
    await call("POST", "/vo/disable").catch((e) => say(e.message));
    simctl("openurl", udid, `context://${query}`);
    await sleep(25);
  }
  say(JSON.stringify(await call("POST", "/session", { bundleId, ...(query === null ? {} : { relaunch: false }) })));
  await sleep(5);
}
// Activates the control whose label holds `text`, then says where VoiceOver is.
async function press(text) {
  say(`\n----- activate "${text}"`);
  try {
    say(JSON.stringify(await call("POST", "/vo/activate", { element: { labelContains: text, index: 0, type: "button" } })));
    await sleep(4);
    say(`focus after: ${JSON.stringify(await call("GET", "/vo/current"))}`);
    return true;
  } catch (e) { say(e.message); return false; }
}
const fixture = (rest) => `e2e-fixture?screen=${rest}`;
(async () => {
  const screens = {
    "1-note": fixture("phone-shell&note=refit"),
    "2a-file-tree": fixture("phone-shell"),
    "2c-share-dialog": fixture("share-dialog"),
    "3a-settings": fixture("settings"),
    "3b-sign-in": "sign-in",
  };
  for (const [name, query] of Object.entries(screens)) {
    try {
      await open(query);
      await record(name, name === "1-note" ? 140 : 90);
      if (name === "2a-file-tree" && (await press("Search"))) await record("2b-search", 60);
      if (name === "1-note") {
        for (const label of ["More", "Share", "Link"]) {
          await open(query);
          if (await press(label)) await record(`2d-after-${label}`, 40);
        }
      }
      if (name === "2c-share-dialog" && (await press("Close"))) await record("2e-after-close", 30);
    } catch (e) { say(`${name}: ${e.message}`); }
  }
})();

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

async function record(name, max = 90, from = "start") {
  say(`\n===== ${name}`);
  for (const [what, run] of [
    ["screenshot", async () => fs.writeFileSync(`${out}/${name}.jpg`, Buffer.from((await call("GET", "/screenshot?width=600")).jpeg, "base64"))],
    ["tree", async () => fs.writeFileSync(`${out}/${name}.tree.json`, JSON.stringify(await call("GET", "/tree"), null, 1))],
    ["walk", async () => { const walk = await call("POST", "/vo/walk", { from, max }); say(JSON.stringify(walk, null, 1)); }],
  ]) {
    try { await run(); } catch (e) { say(`no ${what}: ${e.message}`); }
  }
}
async function open(query) {
  try { await call("POST", "/app/terminate", { bundleId }); } catch (e) { say(e.message); }
  if (query !== null) {
    // Opened by the link with VoiceOver off; VoiceOver is then turned on over that screen.
    await call("POST", "/vo/disable").catch((e) => say(e.message));
    for (let tries = 1; ; tries++) {
      try { simctl("openurl", udid, `context://${query}`); break; } catch (e) { say(e.message); if (tries === 3) throw e; await sleep(30); }
    }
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
  // The note, the way somebody reads it: VoiceOver goes into the text and turns the rotor.
  await open(fixture("phone-shell&note=refit"));
  await record("1-note", 12, "current");
  const step = async (label, path, body) => {
    say(`\n----- ${label}`);
    try { say(JSON.stringify(await call("POST", path, body), null, 1)); return true; } catch (e) { say(e.message); return false; }
  };
  await step("focus the note", "/vo/focus", { element: { labelContains: "Harbor refit plan, note", index: 0 } });
  for (const item of ["Headings", "Links", "Form Controls", "Tables", "Containers", "Lines"]) {
    await step(`rotor ${item}`, "/vo/rotor", { item, list: true });
  }
  await step("go in", "/vo/in");
  await step("walk inside", "/vo/walk", { from: "current", max: 60 });
  await open(fixture("share-dialog"));
  if (await press("What Avery Example can do")) await record("2f-share-role-menu", 30);
  try {
    await call("POST", "/app/terminate", { bundleId });
    say(JSON.stringify(await call("POST", "/session", { bundleId })));
    await sleep(90);
    await record("3b-first-launch", 30);
  } catch (e) { say(`first launch: ${e.message}`); }
})();

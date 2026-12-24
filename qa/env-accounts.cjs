// QA of the environment sign-ins screen (SUPA-300) in real Chromium with its popup blocker on.
// Accounts and answers are synthetic; the screen is the built app's own Bots page. usage: env-accounts.cjs SIDE OUT
const { chromium } = require("../apps/mobile/node_modules/@playwright/test");
const fs = require("fs");
const [side, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const URL_ = "http://127.0.0.1:4873/e2e-fixture?screen=bots-page";
const sleep = (ms) => new Promise((f) => setTimeout(f, ms));
const lines = [];
const say = (tag, name, v) => { const l = `${side} ${tag} ${v === true ? "PASS" : v === false ? "FAIL" : "info"} ${name}${typeof v === "string" ? ": " + v : ""}`; lines.push(l); console.log(l); };
const init = (cfg) => {
  const now = [{ harness: "claude-code", accounts: [{ account: "account-1", connected: true, resting: false, restingUntil: null }] }, { harness: "codex", accounts: [{ account: "account-1", connected: true, resting: true, restingUntil: Date.UTC(2026, 11, 24, 14, 30, 45) }, { account: "account-2", connected: false, resting: false, restingUntil: null }] }, { harness: "antigravity", accounts: [] }];
  window.__qa = { delay: cfg.delay, next: cfg.next };
  window.__managed = async (body) => {
    if (body.op === "environment-status") return { signIns: now };
    if (window.__qa.delay) await new Promise((f) => setTimeout(f, window.__qa.delay));
    return window.__qa.next[body.op] ?? { error: "Unexpected " + body.op };
  };
  const open = window.open; window.__opens = [];
  window.open = function (...a) { window.__opens.push(navigator.userActivation.isActive); return open.apply(window, a); };
};
async function page(b, w, dark, cfg) {
  const c = await b.newContext({ viewport: { width: w, height: w === 390 ? 844 : 900 }, colorScheme: dark ? "dark" : "light", isMobile: w === 390, hasTouch: w === 390, timezoneId: "UTC", locale: "en-US" });
  await c.route("https://signin.example/**", (r) => r.fulfill({ body: "sign-in" }));
  await c.addInitScript(init, cfg);
  const p = await c.newPage(); p.setDefaultTimeout(12000);
  const pops = []; c.on("page", (x) => pops.push(x));
  const id = (x) => p.getByTestId(x);
  await p.goto(URL_, { waitUntil: "domcontentloaded" });
  await id("bots-environment-web-app").waitFor({ timeout: 30000 });
  for (let i = 0; i < 4 && !(await id("env-accounts").isVisible()); i++) { await id("bots-environment-web-app").click(); await id("env-accounts").waitFor({ timeout: 3000 }).catch(() => {}); }
  await id("env-account-disconnect-codex-account-2").waitFor();
  return { c, p, pops, id };
}
async function popup(b, delay) {
  const tag = `popup-${delay}ms`;
  const { c, p, pops, id } = await page(b, 1440, false, { delay, next: { "environment-login-start": { url: "https://signin.example/start", loginId: "l1" } } });
  await sleep(6000); // the press that opened the panel no longer counts
  await id("env-account-add-claude-code").click();
  await sleep(delay + 1500); // nothing touches the page here: Playwright's evaluate would count as a press
  const byItself = pops.length;
  await sleep(5500);
  const link = await id("env-account-reopen").count();
  if (link) { await id("env-account-reopen").click(); await sleep(1500); }
  say(tag, "facts", `opened by itself ${byItself}; press still counted ${await p.evaluate(() => window.__opens[0])}; link on the panel ${link}; windows after pressing it ${pops.length}`);
  say(tag, "the person can reach the sign-in page", byItself > 0 || pops.length > byItself);
  await c.close();
}
async function walk(b, w, dark) {
  const tag = `${w}-${dark ? "dark" : "light"}`;
  const { c, p, id } = await page(b, w, dark, { delay: 0, next: {} });
  p.on("console", (m) => m.type() === "error" && say(tag, "console error", m.text().slice(0, 200)));
  p.on("pageerror", (e) => say(tag, "page error", e.message.slice(0, 200)));
  const set = (delay, next) => p.evaluate(([d, n]) => { window.__qa.delay = d; Object.assign(window.__qa.next, n); }, [delay, next]);
  const text = () => id("env-accounts").innerText();
  const off = async (x) => (await id(x).getAttribute("aria-disabled")) === "true" || (await id(x).isDisabled());
  const shot = async (n) => { await id("env-accounts").scrollIntoViewIfNeeded(); await sleep(250); await id("env-accounts").screenshot({ path: `${out}/${n}-${tag}.png` }); };
  try {
    const t = await text();
    say(tag, "cooldown names the month and has no seconds", /Cooldown until Dec 24.*:30/.test(t) && !/:\d\d:\d\d/.test(t));
    say(tag, "a disconnected account can't be disconnected", await off("env-account-disconnect-codex-account-2"));
    await shot("default"); await p.screenshot({ path: `${out}/page-${tag}.png` });
    await set(300, { "environment-disconnect": { error: "Couldn’t reach the gateway." } });
    await id("env-account-disconnect-codex-account-1").click(); await sleep(1500);
    say(tag, "a failed Disconnect keeps its error", (await text()).includes("Couldn’t reach the gateway.")); await shot("error");
    await id("env-accounts-refresh").click(); await sleep(700);
    say(tag, "Refresh clears the error", !(await text()).includes("Couldn’t reach the gateway."));
    await set(3000, { "environment-login-start": { url: "https://signin.example/start", loginId: "l1" } });
    await id("env-account-add-antigravity").click(); await sleep(400);
    say(tag, "busy: Starting… shows and the other actions are off", (await text()).includes("Starting…") && (await off("env-account-add-codex")) && (await off("env-account-disconnect-claude-code-account-1")) && (await off("env-accounts-refresh"))); await shot("busy");
    await id("env-account-login").waitFor(); await sleep(500); await p.bringToFront(); await shot("code");
    await set(0, { "environment-login-finish": { state: "pending" } });
    await id("env-account-finish").click(); await sleep(700);
    say(tag, "the pending message stays", (await text()).includes("Sign-in is still pending")); await shot("pending");
    await set(0, { "environment-login-finish": { state: "connected" } });
    await id("env-account-code").fill("synthetic-code"); await id("env-account-finish").click(); await sleep(700);
    say(tag, "connected: message shown and the panel closes", (await text()).includes("Account connected.") && !(await id("env-account-login").count())); await shot("connected");
    await set(0, { "environment-login-start": { url: "https://signin.example/start", loginId: "l2", code: "ABCD-1234" } });
    await id("env-account-add-codex").click(); await id("env-account-login").waitFor(); await sleep(500); await p.bringToFront();
    say(tag, "the device code shows", (await text()).includes("ABCD-1234")); await shot("device");
    await id("env-account-cancel").click(); await sleep(300);
    say(tag, "Cancel closes the panel and says a new code is needed", !(await id("env-account-login").count()) && (await text()).includes("new code")); await shot("cancelled");
    say(tag, "no sideways scroll", !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
  } catch (e) { say(tag, "stopped: " + e.message.split("\n")[0], false); await p.screenshot({ path: `${out}/stopped-${tag}.png` }).catch(() => {}); }
  await c.close();
}
(async () => {
  const b = await chromium.launch({ channel: "chromium", ignoreDefaultArgs: ["--disable-popup-blocking"] });
  try {
    for (const d of [500, 7000]) await popup(b, d).catch((e) => say(`popup-${d}ms`, "stopped: " + e.message.split("\n")[0], false));
    for (const [w, d] of [[390, false], [390, true], [1440, false], [1440, true]]) await walk(b, w, d).catch((e) => say(`${w}-${d ? "dark" : "light"}`, "stopped: " + e.message.split("\n")[0], false));
  } finally { await b.close(); }
  fs.writeFileSync(`${out}/result.txt`, lines.join("\n") + "\n");
  // Main is expected to fail some checks; only the fix has to pass all of them.
  if (side === "fix" && lines.some((l) => l.includes(" FAIL "))) process.exit(1);
})();

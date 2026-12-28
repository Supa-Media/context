// Dedicated sign-in container. No restored workspace, grant or model session.
import { boxOf } from "./box.js";
import { deviceCode } from "./codex.js";
import { BOT_USER, HOME, PATH, freshOptions } from "./container.js";
import { keepAliveMs, LOGIN_MS } from "./ledger.js";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function startDeviceLogin(runner) {
  const box = boxOf(runner.ctx);
  await runner.endLogin();
  await runner.storage.put("kind", "login");
  const loginId = crypto.randomUUID().replace(/-/g, "");
  const expires = Date.now() + LOGIN_MS;
  await runner.storage.put("login", { loginId, expires });
  await runner.storage.setAlarm(expires);
  try {
    box.start(freshOptions(box, { enableInternet: true }));
    await box.setInactivityTimeout(keepAliveMs("login"));
    runner.ctx.waitUntil(box.monitor().catch(() => null));
    const script = "umask 077; mkdir -p /tmp/login; (codex login --device-auth > /tmp/login/out 2>&1; touch /tmp/login/done) </dev/null >/dev/null 2>&1 &";
    await (await box.exec(["bash","-c",script], { user: BOT_USER, env: { HOME, PATH, CODEX_HOME: "/tmp/login" }, stdout: "ignore", stderr: "ignore" })).exitCode;
    for (let i = 0; i < 45; i++) {
      await sleep(750);
      const code = deviceCode(await runner.screen());
      if (code) return { loginId, code, expires };
    }
  } catch { /* Never forward provider output. */ }
  await runner.endLogin(loginId);
  return { error: "Sign-in unavailable" };
}

export async function checkDeviceLogin(runner, loginId) {
  const pending = await runner.read("login");
  if (pending?.loginId !== loginId || pending.expires <= Date.now() || !boxOf(runner.ctx).running) return { state: "expired" };
  const out = await (await boxOf(runner.ctx).exec(["bash","-c","if test -e /tmp/login/done; then cat /tmp/login/auth.json || echo failed; fi"], {user:BOT_USER, stderr:"ignore"})).output();
  const raw = new TextDecoder().decode(out.stdout).trim();
  if (!raw) return { state: "pending" };
  await runner.endLogin(loginId);
  try {
    const { access_token, refresh_token, account_id } = JSON.parse(raw).tokens;
    return { state: "connected", access_token, refresh_token, account_id };
  } catch { return { state: "denied" }; }
}

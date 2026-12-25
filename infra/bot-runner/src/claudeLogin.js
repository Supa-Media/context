/**
 * The Claude sign-in (`login:<workspaceId>:<bot>`): `claude setup-token` in a container of its own, its address handed
 * to the app, the person's code written back in, and the token it prints returned. `runner` is the sign-in's own
 * Durable Object (`runner.js`), which ends it.
 */

import { boxOf } from "./box.js";
import { BOT_USER, HOME, PATH, freshOptions } from "./container.js";
import { LOGIN_FINISH_MS, LOGIN_MS, keepAliveMs, loginRefusal } from "./ledger.js";
import { loginCodeCommand, loginFailedOf, loginMarksOf, loginStartCommand, loginTokenOf, loginUrlOf } from "./scripts.js";
import { log } from "./runner.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function startClaudeLogin(runner) {
  await runner.storage.put("kind", "login");
  const container = boxOf(runner.ctx);
  try {
    if (container.running) await container.destroy();
    container.start(freshOptions(container, { enableInternet: true }));
    await container.setInactivityTimeout(keepAliveMs("login"));
    // A pending monitor() keeps this object in memory (up to 15 minutes, `durable_object_io_tasks_prevent_eviction`),
    // so the container never counts as idle while the person signs in (Dev, 2026-12-11: every code came back too late).
    runner.ctx.waitUntil(container.monitor().catch(() => null));
    await (await container.exec(loginStartCommand(), { user: BOT_USER, cwd: HOME, env: { PATH, HOME }, stdout: "ignore", stderr: "ignore" })).exitCode;
    for (let i = 0; i < 60; i += 1) {
      const url = loginUrlOf(await runner.screen());
      if (url !== null) {
        const loginId = crypto.randomUUID().replace(/-/g, "");
        await runner.storage.put("login", { loginId, expires: Date.now() + LOGIN_MS });
        await runner.storage.setAlarm(Date.now() + LOGIN_MS);
        return { loginId, url };
      }
      await sleep(1000);
    }
  } catch {
    // Falls through to the answer below.
  }
  await runner.endLogin();
  return { error: "Claude's sign-in couldn't be started. Try again, or paste a token from claude setup-token." };
}

export async function finishClaudeLogin(runner, { loginId, code }) {
  const login = await runner.read("login");
  const refused = loginRefusal({ login, loginId, now: Date.now(), running: boxOf(runner.ctx).running });
  if (refused !== null) {
    log({ event: "login_refused", ...refused });
    await runner.endLogin(loginId);
    return { error: "That sign-in has ended. Start it again." };
  }
  // Within the gateway's wait (90 s), so the answer it gets is this one.
  const deadline = Date.now() + LOGIN_FINISH_MS;
  try {
    // Only what the sign-in prints after the code counts: the screen before it holds no answer.
    const before = (await runner.screen()).length;
    const wrote = await (await boxOf(runner.ctx).exec(loginCodeCommand(), { user: BOT_USER, env: { PATH, HOME, CODE: code }, stdout: "ignore", stderr: "ignore" })).exitCode;
    if (wrote !== 0) {
      log({ event: "login_code_unwritten", exit: wrote, running: boxOf(runner.ctx).running });
      await runner.endLogin(loginId);
      return { error: "Claude's sign-in stopped before the code arrived. Start it again." };
    }
    while (Date.now() < deadline) {
      await sleep(1000);
      // A newer sign-in took this object over: this one has nothing left to end (Dev, 2026-12-11: an old finish
      // ending its wait closed the sign-in started after it).
      if ((await runner.read("login"))?.loginId !== loginId) return { error: "That sign-in has ended. Start it again." };
      const after = (await runner.screen()).slice(before);
      const token = loginTokenOf(after);
      if (token !== null) {
        await runner.endLogin(loginId);
        return { token };
      }
      if (loginFailedOf(after)) break;
    }
    log({ event: "login_no_token", ...loginMarksOf((await runner.screen()).slice(before)) });
  } catch {
    // Falls through to the answer below.
  }
  await runner.endLogin(loginId);
  return { error: "That code didn't work. Start the sign-in again." };
}

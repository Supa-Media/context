import { agyModels, agyQuota, googleLogin } from "./antigravity.js";
import { freshOptions, AGY_HOME as HOME, AGY_LOGIN_DIR, AGY_USER, PATH, SYSTEM_BUNDLE } from "./container.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const expire = () => ({ state: "expired" });
const fail = (stage) => ({ state: "failed", stage });
const env = { HOME, PATH };
const trust = { SSL_CERT_FILE: SYSTEM_BUNDLE, GRPC_DEFAULT_SSL_ROOTS_FILE_PATH: SYSTEM_BUNDLE };
const auth = "/usr/local/lib/agy-profile.mjs";
async function run(box, cmd, extra = {}) {
  const proc = await box.exec(["bash", "-c", cmd], {
    user: AGY_USER,
    cwd: "/tmp",
    env: { ...env, ...extra },
    stderr: "ignore",
  });
  const output = await proc.output();
  if (output.exitCode !== undefined && output.exitCode !== 0) return "";
  return new TextDecoder().decode(output.stdout).trim();
}
export async function restoreProfile(box, { key, data }) {
  const restored = await run(
    box,
    'umask 077; mkdir -m 700 "$HOME" && node ' + auth + " restore && echo ready",
    { PROFILE_KEY: key, PROFILE_DATA: data },
  );
  return restored === "ready";
}
export async function prepareGoogle(box, profile, model, onStage = () => {}) {
  onStage("profile", "started", "eligible");
  if (!(await restoreProfile(box, profile))) { onStage("profile", "failed", "profile_restore_failed"); return false; }
  onStage("profile", "ok", "eligible");
  onStage("models", "started", "eligible");
  const models = agyModels(await run(box, "timeout 20 agy models", trust));
  if (!models.some((row) => row.id === model)) { onStage("models", "failed", "model_unavailable"); return false; }
  onStage("models", "ok", "eligible");
  onStage("quota", "started", "eligible");
  const groups = agyQuota(await run(box, "timeout 20 agy usage --json", trust));
  const available = (
    groups.length > 0 &&
    groups.every((g) => g.buckets.every((b) => b.remaining > 0))
  );
  onStage("quota", available ? "ok" : "failed", available ? "eligible" : "quota_unavailable");
  return available;
}
async function discover(box, key, model) {
  if (
    !(await run(
      box,
      "timeout 15 agy login --status >/dev/null && echo verified",
    ))
  )
    return fail("account");
  const models = agyModels(await run(box, "timeout 20 agy models"));
  if (!models.length) return fail("models");
  const quota = agyQuota(await run(box, "timeout 20 agy usage --json"));
  if (!quota.length) return fail("quota");
  if (model !== undefined) {
    if (!models.some((m) => m.id === model)) return fail("unavailable");
    if (quota.some((g) => g.buckets.some((b) => b.remaining <= 0)))
      return fail("exhausted");
    if (
      !(await run(
        box,
        "timeout 65 node /usr/local/lib/agy-headless.mjs probe >/dev/null && echo tested",
        { MODEL: model },
      ))
    )
      return fail("probe");
  }
  const data = await run(box, "node " + auth + " seal", { PROFILE_KEY: key });
  return data && data.length <= 96000
    ? { state: "connected", models, quota, data }
    : fail("profile");
}

// Each login has its own alarm and no workspace, bot grant, repository or snapshot.
// The private binding never returns provider stderr or raw login files.
export async function agyAction(runner, ctx, ask) {
  const box = ctx.container;
  const { op, loginId, key } = ask;
  let keep = false;
  try {
    if (op === "login-start") {
      await runner.endLogin();
      const expires = Date.now() + 300000;
      await runner.storage.put({ kind: "login", login: { loginId, expires } });
      await runner.storage.setAlarm(expires);
      box.start(freshOptions(box, { enableInternet: true }));
      await box.setInactivityTimeout(320000);
      ctx.waitUntil(box.monitor().catch(() => null));
      const start = [
        `umask 077; mkdir -m 700 "$HOME" ${AGY_LOGIN_DIR} && mkfifo -m 600 ${AGY_LOGIN_DIR}/answer || exit 1`,
        `(exec 3<>${AGY_LOGIN_DIR}/answer; timeout -k 3 300 agy login --no-browser <&3 2>&1 | sed -un '/https:\\/\\/accounts.google.com\\//p' > ${AGY_LOGIN_DIR}/url; echo \${PIPESTATUS[0]} > ${AGY_LOGIN_DIR}/ended) </dev/null >/dev/null 2>&1 &`,
      ].join("\n");
      await (
        await box.exec(["bash", "-c", start], {
          user: AGY_USER,
          env,
          cwd: "/tmp",
          stdout: "ignore",
          stderr: "ignore",
        })
      ).exitCode;
      for (let n = 0; n < 40; n++) {
        await sleep(500);
        const url = googleLogin(await run(box, `cat ${AGY_LOGIN_DIR}/url`));
        if (url) {
          keep = true;
          return { state: "pending", url, loginId, expires };
        }
        if (await run(box, `cat ${AGY_LOGIN_DIR}/ended`)) break;
      }
      return fail("start");
    }
    if (op === "login-finish" || op === "login-cancel") {
      const pending = await runner.read("login");
      if (pending?.loginId !== loginId) {
        keep = true;
        return expire();
      }
      if (pending.expires <= Date.now() || !box.running) return expire();
      if (op === "login-cancel") return { state: "cancelled" };
      if (ask.code) {
        const sent = await run(
          box,
          `timeout 4 bash -c 'printf "%s\\n" "$ANSWER" > ${AGY_LOGIN_DIR}/answer' && echo sent`,
          { ANSWER: ask.code },
        );
        if (!sent) return expire();
      }
      for (let n = 0; n < (ask.code ? 35 : 1); n++) {
        const done = await run(box, `cat ${AGY_LOGIN_DIR}/ended`);
        if (done)
          return done === "0"
            ? await discover(box, key)
            : done === "124"
              ? expire()
              : { state: "denied" };
        if (ask.code) await sleep(500);
      }
      keep = true;
      return { state: "pending" };
    }
    box.start(freshOptions(box, { enableInternet: true }));
    await box.setInactivityTimeout(150000);
    if (!(await restoreProfile(box, ask))) return fail("restore");
    return await discover(box, key, ask.model);
  } catch {
    return fail("container");
  } finally {
    if (!keep) await runner.endLogin();
  }
}

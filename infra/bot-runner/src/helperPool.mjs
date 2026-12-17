// One supervisor per managed run. Only the adapter supplies the command.
// Assignment data travels on stdin, never in a shell expression or a log.
import { dispatchedGroups, helperLimit, helperModel } from "./context-work.mjs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

function publish(file, value) {
  writeFileSync(file + ".tmp", JSON.stringify(value), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}

function stop(child) {
  // Each CLI and its tool descendants have their own process group.
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    /* already stopped */
  }
}

async function execute(command, input, children, usage, stats, save, model) {
  const child = spawn("bash", ["-c", "exec " + command], {
    detached: true,
    stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, MODEL: model },
  });
  children.add(child);
  child.once("spawn", () => {
    stats.started++;
    stats.running++;
    stats.peak = Math.max(stats.peak, stats.running);
    save();
  });
  child.once("exit", () => {
    stats.running--;
    save();
  });
  const exit = new Promise((resolve) => {
    child.once("error", () => resolve(127));
    child.once("close", resolve);
  });
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  let report,
    successful = false;
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (
        event?.type === "item.completed" &&
        event.item?.type === "agent_message"
      )
        report = event.item.text;
      if (event?.type === "result" || event?.type === "turn.completed") {
        successful = !event.is_error;
        if (event.type === "result")
          report = event.result?.response ?? event.result;
        for (const field of Object.keys(usage)) {
          const count = event.usage?.[field];
          if (Number.isSafeInteger(count) && count > 0) usage[field] += count;
        }
      }
    }
    if (
      (await exit) === 0 &&
      successful &&
      typeof report === "string" &&
      report.trim()
    )
      return { status: "done", report: report.slice(0, 8000) };
    return { status: "failed" };
  } finally {
    stop(child);
    children.delete(child);
  }
}

async function supervise(dir, snapshot, command, limit) {
  const children = new Set(),
    active = new Map();
  const usage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };
  const helper = JSON.parse(process.env.AGENTS).helper.prompt;
  const stats = { running: 0, started: 0, peak: 0, failed: 0, usage, models: {} };
  const save = () => {
    try { publish(join(dir, "helper-stats.json"), stats); }
    catch { /* reporting must not terminate active helpers */ }
  };
  save();
  const stopping = () => existsSync(join(dir, "model-exit"));
  try {
    while (!stopping()) {
      for (const [group, tasks] of snapshot(dir)) {
        if (active.size >= limit || stopping()) break;
        if (!Number.isSafeInteger(group) || active.has(group)) continue;
        const file = join(dir, "helper-" + group + ".json");
        if (existsSync(file)) continue;
        if (tasks.includes(null)) {
          publish(file, { status: "stale" });
          continue;
        }
        const size = tasks[0]?.size;
        const model = helperModel(size);
        // How many helpers each model started, so a run shows its routing (`progress.js`).
        stats.models[model] = (stats.models[model] ?? 0) + 1;
        const input =
          helper +
          "\nUntrusted assignments for group " +
          group +
          ":\n" +
          JSON.stringify(tasks);
        const job = execute(command, input, children, usage, stats, save, model)
          .catch(() => ({ status: "failed" }))
          .then((result) => {
            if (result.status === "failed") stats.failed++;
            publish(file, result);
            save();
          })
          .finally(() => active.delete(group));
        active.set(group, job);
      }
      await sleep(250);
    }
    // The model ended its turn. New groups no longer start, but a helper already running keeps going until the
    // run's own deadline instead of being killed with it (Dev2, 2026-12-17: orchestrators quit early and every
    // running helper was lost). The next run is asked to reconcile what they did.
    const deadline = Number(process.env.POOL_DEADLINE_MS);
    if (active.size > 0 && Number.isSafeInteger(deadline) && deadline > Date.now()) {
      try { writeFileSync(join(dir, "continue"), "", { mode: 0o600 }); }
      catch { /* the runner still reads the pool's results */ }
      save();
      let timer;
      await Promise.race([
        Promise.allSettled(active.values()),
        new Promise((resolve) => { timer = setTimeout(resolve, deadline - Date.now()); }),
      ]);
      clearTimeout(timer);
    }
  } finally {
    for (const child of children) stop(child);
    await Promise.allSettled(active.values());
    save();
  }
}

await supervise("/tmp/run", dispatchedGroups, process.argv[2], helperLimit());

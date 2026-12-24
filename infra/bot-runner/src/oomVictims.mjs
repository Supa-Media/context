// Which program an out-of-memory kill hit (SUPA-241). The kernel log gives only a process's own name, "node" for a
// helper's tools and builds alike, and its process numbers are the machine's, not this container's. So the pool keeps
// the last reading of the box's larger processes, and when the kill count rises, looks for the one that is gone.
// Programs only: an argument can hold a key, so none is ever kept.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stderrTail } from "./scrub.mjs";
import { processTable } from "./threads.mjs";

/** A process holding less than this is not kept: the kernel ends the large ones. */
const KEPT_KIB = 32 * 1024;
/** How many kills a run names, as many as its session note prints. */
const MAX_VICTIMS = 8;
/** What only carries another program. The program above it says more. */
const CARRIERS = new Set(["bash", "sh", "dash", "env", "timeout", "nice", "sudo", "flock", "heavy-lock.sh", "light-run", "node"]);

/** Node's own flags that never take the next word. */
const VALUELESS = new Set(["--enable-source-maps", "--expose-gc", "--no-warnings", "--no-deprecation", "--test"]);

const clean = (name) => {
  const text = stderrTail(name, 200);
  return /^[A-Za-z0-9@][A-Za-z0-9@._+/-]{0,59}$/.test(text) ? text : null;
};

/** The program a command line runs, never an argument: "claude", "expo/cli", "typecheck.js", or plain "node". */
export function programOf(argv) {
  const base = (word) => word.split("/").pop();
  // A process that renamed itself has its whole title, arguments included, in the first word.
  const program = base((argv[0] ?? "").trim().split(/\s/)[0]);
  if (!/^(node(js|22)?|MainThread)$/.test(program)) return clean(program);
  const at = argv.findIndex((word, i) => i > 0 && word && !word.startsWith("-"));
  const script = argv[at] ?? "";
  // The word after a flag may be that flag's value, a key included, so it is the script only when every flag before it
  // carries its own value ("--flag=value") or is known to take none.
  const sure = at > 0 && argv.slice(1, at).every((flag) => /^--(?!(?:eval|print|run)=)[a-z-]+=/.test(flag) || VALUELESS.has(flag));
  if (!sure || /\s/.test(script) || !(script.startsWith("/") || /\.[cm]?[jt]s$/.test(script))) return "node";
  const pack = /.*\/node_modules\/((?:@[^/]+\/)?[^/@.][^/]*)\//.exec(script)?.[1];
  return clean((pack ? pack + "/" : "") + base(script).replace(pack ? /\.[cm]?js$/ : /$^/, "")) ?? "node";
}

/** The kernel log's kills, oldest first: the process's name, its memory in KiB, and whether it was in a helper, when that is known. */
export function kernelKills(log) {
  const kills = [];
  for (const line of log.split("\n")) {
    const name = /Killed process [0-9]+ \(([A-Za-z0-9_.:-]{1,16})\)/.exec(line)?.[1];
    if (!name) continue;
    const kib = (key) => Number(new RegExp(`${key}-rss:(\\d{1,12})kB`).exec(line)?.[1] ?? 0);
    // A helper and what it runs start at 500 (`threads.mjs` preferForOom) and everything else at 0. A program may set
    // its own: Chromium's renderers are 300 wherever they run, which says nothing.
    const score = /oom_score_adj:(-?\d+)/.exec(line)?.[1];
    kills.push({ name, kib: kib("anon") + kib("shmem"), helper: score === "500" ? true : score === "0" ? false : undefined });
  }
  return kills;
}

const readKernelLog = () => execFileSync("dmesg", { encoding: "utf8", timeout: 3000, maxBuffer: 16 * 1048576, stdio: ["ignore", "pipe", "ignore"] });

/** Watches one box. `sample(children)` returns the kills since the last call, named as far as they can be. */
export function oomWatch({ proc = "/proc", cgroup = "/sys/fs/cgroup", kernelLog = readKernelLog } = {}) {
  const count = () => {
    try { return Number(/^oom_kill (\d{1,9})$/m.exec(readFileSync(join(cgroup, "memory.events"), "utf8"))?.[1] ?? 0); } catch { return 0; }
  };
  const argv = (pid) => { try { return readFileSync(join(proc, String(pid), "cmdline"), "utf8").split("\0"); } catch { return []; } };
  let seen = count(), kept = new Map();

  const describe = (table, pid, children) => {
    const each = table.get(pid);
    const program = programOf(argv(pid));
    const line = [pid];
    for (let up = each.ppid; line.length < 64 && table.has(up); up = table.get(up).ppid) line.push(up);
    const parent = line.slice(1).map((up) => programOf(argv(up))).find((name) => name && name !== program && !CARRIERS.has(name));
    // Under the helper, or in a group it was seen using when the command between them has ended.
    const helper = [...children].find((child) => line.includes(child.pid) || child.watch?.groups.has(each.group))?.group;
    return { name: each.name, own: each.own, program, parent, helper: helper === undefined ? undefined : Number(helper) };
  };

  return {
    sample(children = []) {
      const table = processTable(proc);
      const now = count();
      const victims = [];
      if (now > seen) {
        let kills = [];
        try { kills = kernelKills(kernelLog()).slice(-Math.min(now - seen, MAX_VICTIMS)); } catch { /* the count still says it happened */ }
        // A killed process its parent has not collected yet is still listed, holding nothing.
        // Read again: the kill may have come between the first reading and the count.
        const after = processTable(proc);
        const gone = [...kept].filter(([pid]) => !after.get(pid)?.rss).map(([, each]) => each);
        for (const { name, kib, helper } of kills) {
          // The closest in size of that name. One more than four times off is not claimed to be it.
          const match = gone.filter((each) => each.name === name && each.own * 4 >= kib && each.own <= kib * 4 && (helper === undefined || (each.helper !== undefined) === helper))
            .sort((a, b) => Math.abs(a.own - kib) - Math.abs(b.own - kib))[0];
          if (match) gone.splice(gone.indexOf(match), 1);
          const inHelper = match?.helper !== undefined ? true : helper;
          victims.push({ name, ...(inHelper === undefined ? {} : { inHelper }), ...(match?.program ? { program: match.program } : {}), ...(match?.parent ? { parent: match.parent } : {}),
            ...(match && Number.isSafeInteger(match.helper) ? { helper: match.helper } : {}) });
        }
      }
      seen = now;
      kept = new Map([...table].filter(([, each]) => each.own >= KEPT_KIB).map(([pid]) => [pid, describe(table, pid, children)]));
      return victims;
    },
  };
}

/** Adds the kills since the last reading to the run's stats; true when there were any. */
export function noteVictims(stats, watch, children) {
  const victims = watch.sample(children);
  if (victims.length) stats.oomVictims = [...(stats.oomVictims ?? []), ...victims].slice(-MAX_VICTIMS);
  return victims.length > 0;
}

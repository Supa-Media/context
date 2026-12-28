// How fast this Mac is at this moment. A cloud Mac is a virtual machine, and the
// same launch takes ten times longer at some moments than at others.
import { execFileSync } from "node:child_process";
import { loadavg } from "node:os";

const timed = (work) => {
  const at = performance.now();
  work();
  return Math.round(performance.now() - at);
};

export function machineNow() {
  const busy = execFileSync("ps", ["-A", "-r", "-c", "-o", "pcpu=", "-o", "comm="], { encoding: "utf8" }).trim().split("\n").slice(0, 4).map((line) => line.trim());
  return {
    load: Math.round(loadavg()[0] * 10) / 10,
    // Plain arithmetic.
    cpuMs: timed(() => { let x = 1; for (let i = 0; i < 5e7; i += 1) x = (x * 31 + i) | 0; return x; }),
    // Memory never touched before, which is most of what starting a process is.
    memoryMs: timed(() => { const block = Buffer.allocUnsafeSlow(256 << 20); for (let i = 0; i < block.length; i += 4096) block[i] = 1; }),
    // Starting a small program.
    startMs: timed(() => { for (let i = 0; i < 10; i += 1) execFileSync("/usr/bin/true"); }),
    busy,
  };
}

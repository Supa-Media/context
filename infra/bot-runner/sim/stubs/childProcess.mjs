/** `node:child_process` for the box's own files: a process started in a simulated box is one of its scripted ones. */
import * as real from "node:child_process";
import { currentScope } from "../clock.mjs";

export function spawn(program, args, options) {
  const box = currentScope()?.box;
  return box ? box.spawn(program, args, options) : real.spawn(program, args, options);
}

export function execFileSync(program, args, options) {
  const box = currentScope()?.box;
  return box && args?.includes("--status") ? box.lockStatus() : real.execFileSync(program, args, options);
}

export const { exec, execFile, execSync, fork, spawnSync } = real;

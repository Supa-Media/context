/**
 * Node's files for the box's supervisor, with no process list and no memory counters: those would be this machine's own.
 * A simulated process never has a real process id (`box.mjs`), so the supervisor finds none of its helpers either way.
 * Reading the real list on every simulated 5 seconds was more than half of a simulated day's time (Dev, 2026-12-25).
 */
import { readdirSync as readFolder, readFileSync as readFile } from "node:fs";

export * from "node:fs";

const THIS_MACHINE = /^\/(proc|sys)(\/|$)/;
const absent = (path) => Object.assign(new Error(`${path} is this machine's, not the simulated box's`), { code: "ENOENT" });

export function readdirSync(path, ...rest) {
  if (THIS_MACHINE.test(String(path))) throw absent(path);
  return readFolder(path, ...rest);
}

export function readFileSync(path, ...rest) {
  if (typeof path === "string" && THIS_MACHINE.test(path)) throw absent(path);
  return readFile(path, ...rest);
}

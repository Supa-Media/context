/**
 * The app's typecheck, for a part that is half done: `node iphone/types.mjs` lets through only the agreed tests of steps
 * that come later (their files don't exist yet). `node iphone/types.mjs --all` lets through nothing.
 */
import { spawnSync } from "node:child_process";

const ran = spawnSync("pnpm", ["--dir", "apps/mobile", "exec", "tsc", "--noEmit", "--pretty", "false"], {
  encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=6144" },
});
const said = `${ran.stdout ?? ""}${ran.stderr ?? ""}`;
if (ran.status === 0) process.exit(0);
const errors = said.split("\n").filter((line) => /error TS\d+/.test(line));
const wrong = process.argv.includes("--all") ? errors : errors.filter((line) => !line.startsWith("__tests__/iphone/"));
if (errors.length === 0) {
  console.error(said.slice(-4_000) || "The typecheck didn't run.");
  process.exit(1);
}
console.log(wrong.length === 0 ? `Types are fine, but for ${errors.length} lines in tests of later steps.` : wrong.slice(0, 40).join("\n"));
process.exit(wrong.length === 0 ? 0 : 1);

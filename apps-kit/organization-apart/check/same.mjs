/** A file that moved is the same file: every line but its imports and comments.  node same.mjs <old> <new> */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
const [from, to] = process.argv.slice(2);
const code = (text) => text.replace(/^import[\s\S]*?from\s+["'][^"']+["'];?$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").split("\n").map((line) => line.trimEnd()).filter(Boolean);
if (existsSync(from)) { console.error(`${from} is still there.`); process.exit(1); }
const was = code(execFileSync("git", ["show", `${process.env.START}:${from}`], { encoding: "utf8" })), now = code(readFileSync(to, "utf8"));
const at = was.findIndex((line, i) => line !== now[i]);
if (at !== -1 || was.length !== now.length) { console.error(`${to} isn't the same as ${from} was.\nwas: ${was[at] ?? "(nothing)"}\nnow: ${now[at] ?? now[was.length] ?? "(nothing)"}`); process.exit(1); }
console.log(`${to} is ${from}, moved.`);

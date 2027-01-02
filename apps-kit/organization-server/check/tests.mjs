/** No test is lost when files move: every test's name that was there is there still. */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
const folder = "apps/mobile/__tests__";
const names = (text) => text.split("\n").flatMap((line) => [...line.matchAll(/^\s*(?:test|it)(?:\.each\([\s\S]*?\))?\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g)].map(([, , name]) => name));
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
const was = names(git("grep", "-hE", "^\\s*(test|it)(\\.each.*)?\\(", process.env.START, "--", folder));
const now = names(readdirSync(folder, { recursive: true }).filter((name) => /\.[cm]?[jt]sx?$/.test(name)).map((name) => readFileSync(`${folder}/${name}`, "utf8")).join("\n"));
const left = new Map();
for (const name of now) left.set(name, (left.get(name) ?? 0) + 1);
const lost = was.filter((name) => { const n = left.get(name) ?? 0; left.set(name, n - 1); return n <= 0; });
if (lost.length || was.length < 1000) { console.error(`Lost tests (${lost.length} of ${was.length}):\n${lost.slice(0, 20).join("\n")}`); process.exit(1); }
console.log(`All ${was.length} tests are still there.`);

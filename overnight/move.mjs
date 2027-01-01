/**
 * Moves folders and every path that names them, in one go, so a move can't be half done.
 *
 *   node overnight/move.mjs <from> <to> [<from> <to> ...]     paths from the repository's root
 *
 * It rewrites relative and `@/` imports (`import`, `require`, `import()`, `jest.mock`, files read by a path), inside
 * the moved files and everywhere else, and whole paths written in scripts, JSON lists and docs. It changes nothing but
 * paths. It prints what still mentions an old folder's name by itself: read each of those lines.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, posix } from "node:path";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
const tryGrep = (...args) => { try { return git(...args); } catch { return ""; } };
const pairs = [];
const args = process.argv.slice(2).map((path) => path.replace(/\/$/, ""));
if (args.length === 0 || args.length % 2) throw new Error("give pairs: <from> <to>");
for (let i = 0; i < args.length; i += 2) {
  if (!existsSync(args[i])) throw new Error(`${args[i]} is not there. Was it moved already?`);
  if (existsSync(args[i + 1])) throw new Error(`${args[i + 1]} is there already`);
  pairs.push([args[i], args[i + 1]]);
}
if (git("status", "--porcelain").trim()) throw new Error("commit first: this starts from a clean tree, so `git reset --hard` undoes it");

const APP = "apps/mobile/";
const moved = (path) => {
  for (const [from, to] of pairs) if (path === from || path.startsWith(`${from}/`)) return to + path.slice(from.length);
  return path;
};
const isFile = (path) => existsSync(path) && statSync(path).isFile();
const ENDS = [".ts", ".tsx", ".web.ts", ".web.tsx", ".native.ts", ".native.tsx", ".ios.ts", ".ios.tsx", ".android.ts", ".android.tsx", ".d.ts", ".js", ".cjs", ".mjs", ".json", "/index.ts", "/index.tsx", "/index.js"];
const real = (path) => existsSync(path) || ENDS.some((end) => isFile(path + end));

const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const TEXT = /\.(?:[cm]?[jt]sx?|json|md|ya?ml|toml|list)$/;
const files = git("ls-files", "-z").split("\0").filter((file) => TEXT.test(file) && !file.startsWith("overnight/") && isFile(file));

const changes = new Map();
for (const file of files) {
  const before = readFileSync(file, "utf8");
  let text = before;
  const home = posix.dirname(file);
  const newHome = posix.dirname(moved(file));
  if (SOURCE.test(file) && file.startsWith(APP)) {
    text = text.replace(/(["'`])((?:\.{1,2}|@)\/[^"'`\n$]*)\1/g, (whole, quote, spec) => {
      const aliased = spec.startsWith("@/");
      const was = aliased ? APP + spec.slice(2) : posix.join(home, spec);
      if (!real(was.replace(/\/$/, ""))) return whole;
      const now = moved(was);
      if (aliased) return now === was ? whole : `${quote}@/${now.slice(APP.length)}${quote}`;
      if (now === was && newHome === home) return whole;
      const next = posix.relative(newHome, now) || ".";
      return `${quote}${next.startsWith(".") ? next : `./${next}`}${spec.endsWith("/") ? "/" : ""}${quote}`;
    });
  }
  // Whole paths, as scripts, lists and docs write them: from the root, from the app, or from `features/`.
  for (const [from, to] of pairs) {
    for (const cut of ["", APP, `${APP}features/`]) {
      if (!from.startsWith(cut)) continue;
      const old = from.slice(cut.length), now = to.slice(cut.length);
      if (!old.includes("/")) continue;
      const safe = old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text = text.replace(new RegExp(`(?<![\\w./@-])${safe}(?=[/"'\`)\\s]|$)`, "gm"), now);
      if (cut === "") text = text.replace(new RegExp(`((?:\\.\\./)+)${safe}(?=/)`, "g"), (_whole, up) => up + now);
    }
    // And a file named in a few words, as comments and a few tests do: `orgPage/OrgViews.tsx`.
    const short = posix.basename(from), owner = from.split("/").slice(-2).join("/");
    for (const pattern of [owner, short]) {
      const now = to.startsWith(`${APP}features/console/`) ? to.slice(`${APP}features/console/`.length) : posix.basename(to);
      const safe = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const named = new RegExp(`(?<![\\w./@-])${safe}/((?:[\\w.-]+/)*[\\w.-]+\\.tsx?)`, "g");
      text = text.replace(named, (whole, rest) => (isFile(`${from}/${rest}`) ? `${now}/${rest}` : whole));
    }
  }
  if (text !== before) changes.set(file, text);
}
for (const [file, text] of changes) writeFileSync(file, text);
for (const [from, to] of pairs) {
  mkdirSync(dirname(to), { recursive: true });
  git("mv", from, to);
}
git("add", "-A");
console.log(`moved ${pairs.length} folders; ${changes.size} files had paths to change`);

const last = [...new Set(pairs.map(([from]) => from.split("/").slice(-1)[0]))];
const left = tryGrep("grep", "-nP", pairs.map(([from]) => `(?<![\\w/-])${from.split("/").slice(-1)}/[\\w/.-]+\\.tsx?|console/${from.split("/").slice(-1)}/`).join("|"), "--", ":!overnight").split("\n").filter((line) => {
  // A line that only names the new place is done.
  const rest = pairs.reduce((text, [, to]) => text.split(to.replace(`${APP}features/`, "")).join("").split(to.replace(`${APP}features/console/`, "")).join(""), line);
  return pairs.some(([from]) => new RegExp(`(?<![\\w/-])${from.split("/").slice(-1)}/[\\w/.-]+\\.tsx?|console/${from.split("/").slice(-1)}/`).test(rest));
});
console.log(`${left.length} lines still name an old folder (${last.join(", ")}):`);
for (const line of left.slice(0, 60)) console.log(`  ${line.slice(0, 220)}`);

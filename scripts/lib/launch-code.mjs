/**
 * What the web app loads before its first screen, followed from its routes through imports that run at once. An
 * `import()` arrives later and is not followed, and neither is the `require` beside one: that is the branch a build with
 * code split drops (apps/mobile/features/app/lazyView.tsx). Libraries are named, not opened.
 *
 * It reads source, so it is quick enough for `pnpm check`. The real download is measured on main by
 * scripts/web-first-load-budget.mjs.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { appPackages } from "../import-reach.mjs";

const FROM = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)([^'";]*?)\bfrom\s*["']([^"']+)["']/g;
const BARE = /(?:^|\n)\s*import\s*["']([^"']+)["']/g;
const REQUIRE = /\brequire\(\s*["']([^"']+)["']\s*\)/g;
/** Web first, as Metro resolves it. */
const ENDINGS = ["", ".web.tsx", ".web.ts", ".web.js", ".tsx", ".ts", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const INDEXES = ["/index.web.tsx", "/index.web.ts", "/index.tsx", "/index.ts", "/index.js", "/index.mjs"];
const SOURCE = /\.(?:[cm]?js|jsx|tsx?)$/;
const ENTRY_DIR = "apps/mobile/app";

/** `import { type A, type B }` is erased, so it loads nothing. */
const onlyTypes = (names) => {
  const inside = names.match(/^\s*\{([\s\S]*)\}\s*$/);
  if (!inside) return false;
  const each = inside[1].replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "").split(",").map((name) => name.trim()).filter(Boolean);
  return each.length > 0 && each.every((name) => name.startsWith("type "));
};

/** What one file loads as it starts. */
export function startsWith(text) {
  const found = [];
  for (const [, names, from] of text.matchAll(FROM)) if (!onlyTypes(names)) found.push(from);
  for (const [, from] of text.matchAll(BARE)) found.push(from);
  if (!text.includes("EXPO_PUBLIC_CODE_SPLIT")) {
    const code = text.split("\n").filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line)).join("\n");
    for (const [, from] of code.matchAll(REQUIRE)) found.push(from);
  }
  return found;
}

/** Characters of code: comment lines, blank lines and indentation are gone from the build too. */
export function codeSize(text) {
  let size = 0;
  for (const line of text.split("\n")) {
    const code = line.trim();
    if (code !== "" && !/^(?:\/\/|\*|\/\*)/.test(code)) size += code.length + 1;
  }
  return size;
}

function routes(root, dir = ENTRY_DIR) {
  const out = [];
  for (const each of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${each.name}`;
    if (each.isDirectory()) out.push(...routes(root, path));
    else if (/\.tsx?$/.test(each.name) && !/\.(?:native|ios|android|test)\.|\.d\.ts$/.test(each.name)) out.push(path);
  }
  return out;
}

/** `{ files, libraries, size }`: repository files with their sizes, and the names of the libraries they load. */
export function launchCode(root, entries = routes(root)) {
  const packages = appPackages(root);
  const files = new Map();
  const libraries = new Set();
  const isFile = (path) => existsSync(join(root, path)) && statSync(join(root, path)).isFile();
  const find = (base) => {
    for (const ending of ENDINGS) if (isFile(base + ending)) return base + ending;
    for (const index of INDEXES) if (isFile(base + index)) return base + index;
    return null;
  };
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop();
    if (files.has(file)) continue;
    const text = readFileSync(join(root, file), "utf8");
    files.set(file, codeSize(text));
    if (!SOURCE.test(file)) continue;
    for (const from of startsWith(text)) {
      const parts = from.split("/");
      const name = from.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
      const own = packages.get(name);
      let base = null;
      if (from.startsWith(".")) base = relative(root, resolve(root, dirname(file), from)).replaceAll("\\", "/");
      else if (own) base = from.length > name.length ? `${own.dir}${from.slice(name.length)}` : own.main ? `${own.dir}/${own.main}` : null;
      else libraries.add(name);
      const next = base && (find(base.replace(/^(.*)\/\.\//, "$1/")) ?? find(base.replace(/\.(?:m?js|ts)$/, "")));
      if (next) queue.push(next);
    }
  }
  return { files, libraries: [...libraries].sort(), size: [...files.values()].reduce((sum, size) => sum + size, 0) };
}

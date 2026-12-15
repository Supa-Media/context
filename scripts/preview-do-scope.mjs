#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { posix } from "node:path";
import { pathToFileURL } from "node:url";

const GATEWAY = "apps/mcp";
const CONFIG = `${GATEWAY}/wrangler.toml`;
const ENTRY = `${GATEWAY}/src/index.js`;
const SOURCE = /\.[cm]?[jt]sx?$/;
const EXTENSIONS = [".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".json"];

const globalInput = (path) =>
  path === ENTRY || path === CONFIG ||
  /^(?:package\.json|pnpm-(?:lock|workspace)\.yaml|\.npmrc|\.pnpmfile\.[cm]?js|tsconfig[^/]*\.json|turbo\.json)$/.test(path) ||
  /^(?:patches\/|packages\/(?:sandbox|emulators)\/|\.github\/(?:actions\/|workflows\/[^/]*preview))/.test(path) ||
  /^scripts\/.*(?:preview|tex-preview)/.test(path) ||
  /(?:^|\/)(?:package\.json|\.npmrc|(?:tsconfig|jsconfig)[^/]*\.json)$/.test(path) &&
    path.startsWith(`${GATEWAY}/`) || path.startsWith(`${GATEWAY}/wasm/`);

function classEntries(config, entry) {
  if (!/^main\s*=\s*["']src\/index\.js["']\s*(?:#.*)?$/m.test(config)) throw new Error();
  // Local Durable Object classes are introduced by Wrangler migrations.
  const classes = new Set();
  for (const match of config.matchAll(/^\s*new_(?:sqlite_)?classes\s*=\s*(\[[^\]]*\])/gm)) {
    for (const name of match[1].matchAll(/["']([A-Za-z_$][\w$]*)["']/g)) classes.add(name[1]);
  }
  // Bindings may also reference transferred or renamed classes.
  for (const match of config.matchAll(/^\s*class_name\s*=\s*["']([A-Za-z_$][\w$]*)["']/gm)) classes.add(match[1]);
  const remote = new Set();
  for (const section of config.split(/^\[/m)) {
    const match = section.match(/^\s*class_name\s*=\s*["']([A-Za-z_$][\w$]*)["']/m);
    if (match && /^\s*script_name\s*=/m.test(section)) remote.add(match[1]);
  }
  // Historical migrations include classes that were retired or moved to Tex.
  const historical = new Set();
  for (const match of config.matchAll(/^\s*deleted_classes\s*=\s*(\[[^\]]*\])/gm)) {
    for (const name of match[1].matchAll(/["']([A-Za-z_$][\w$]*)["']/g)) historical.add(name[1]);
  }
  const roots = [];
  for (const name of classes) {
    if (new RegExp(`\\bexport\\s+(?:const|class)\\s+${name}\\b`).test(entry)) {
      const alias = entry.match(new RegExp(`\\bexport\\s+const\\s+${name}\\s*=\\s*(\\w+)\\s*;`))?.[1];
      // PresenceRoom subclasses its implementation in the entrypoint.
      const implementation = name === "PresenceRoom" && alias === "AuthorizedPresenceRoom"
        ? entry.match(/\bclass\s+AuthorizedPresenceRoom\s+extends\s+(\w+)/)?.[1]
        : alias;
      if (!implementation) throw new Error();
      const declaration = [...entry.matchAll(/\bimport\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)]
        .find(([, bindings]) => bindings.split(",").some((binding) => binding.trim().split(/\s+as\s+/).at(-1) === implementation));
      if (!declaration) throw new Error();
      roots.push(declaration[2]);
      if (name === "PresenceRoom") roots.push("./live/relayAuthorization.js");
    } else {
      const reexport = [...entry.matchAll(/\bexport\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)]
        .find(([, bindings]) => bindings.split(",").some((binding) => binding.trim().split(/\s+as\s+/).at(-1) === name));
      if (reexport) roots.push(reexport[2]);
      else if (!remote.has(name) && !historical.has(name)) throw new Error();
    }
  }
  if (!roots.length) throw new Error();
  return roots;
}

function imports(source) {
  const specifiers = [];
  // Match quoted strings before comments so a URL or comment marker inside a
  // literal cannot consume the imports that follow it.
  source = source.replace(/"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,
    (token) => token.startsWith("/") ? " " : token);
  // Capture literal imports, re-exports and CommonJS dependencies, including
  // imports split over lines. Unresolved local paths and computed imports
  // leave the graph unproven.
  const gap = String.raw`\s*`;
  const literal = String.raw`(["'])([^"'\\\r\n]+)\1`;
  const statics = new RegExp(String.raw`\b(?:import\s*(?:(?:[\w$]+(?:\s*,\s*)?)?(?:\*\s+as\s+[\w$]+|\{[^}]*\})?\s*from\s*)?|export\s*(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*)${literal}`, "g");
  for (const match of source.matchAll(statics)) specifiers.push(match[2]);
  const calls = new RegExp(String.raw`\b(?:import|require)(?:\s*\.\s*resolve)?${gap}\(${gap}`, "g");
  const argument = new RegExp(String.raw`^${literal}${gap}\)`);
  for (const match of source.matchAll(calls)) {
    const value = source.slice(match.index + match[0].length).match(argument);
    if (!value) throw new Error();
    specifiers.push(value[2]);
  }
  return specifiers;
}

function graph(git, revision, blobs) {
  const files = new Map();
  for (const record of git("ls-tree", "-rz", revision).split("\0").filter(Boolean)) {
    const [, mode, type, oid, path] = record.match(/^(\d+) (\w+) ([a-f0-9]+)\t([\s\S]+)$/) ?? [];
    if (!path) throw new Error();
    files.set(path, { mode, type, oid });
  }
  const read = (path) => {
    const file = files.get(path);
    if (file?.type !== "blob" || file.mode === "120000") throw new Error();
    if (!blobs.has(file.oid)) blobs.set(file.oid, git("cat-file", "blob", file.oid));
    return blobs.get(file.oid);
  };
  const reached = new Set();
  const prefixes = new Set();
  const queue = [];
  function follow(path, specifier) {
    if (specifier.startsWith("#")) {
      let dir = posix.dirname(path);
      while (!files.has(`${dir}/package.json`) && dir !== ".") dir = posix.dirname(dir);
      const manifest = `${dir}/package.json`.replace(/^\.\//, "");
      const conditions = JSON.parse(read(manifest)).imports?.[specifier];
      const targets = typeof conditions === "string" ? [conditions] : Object.values(conditions ?? {});
      if (!targets.length || targets.some((target) => typeof target !== "string" || !target.startsWith("./"))) throw new Error();
      reached.add(manifest);
      for (const target of targets) follow(manifest, target);
      return;
    }
    if (!specifier.startsWith(".")) {
      if (specifier.startsWith("node:") || specifier.startsWith("cloudflare:")) return;
      if (!/^(?:@[\w.-]+\/)?[\w.-]+(?:\/[\w./-]+)?$/.test(specifier)) throw new Error();
      const name = specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
      for (const [packageName, dir] of workspace) {
        if (packageName !== name || prefixes.has(dir)) continue;
        prefixes.add(dir);
        // A workspace manifest's conditional exports can pick any file in
        // the package. Follow its declared deps as well as watching its files.
        const manifest = JSON.parse(read(`${dir}package.json`));
        for (const dep of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies })) {
          follow(path, dep);
        }
        // Workspace code also uses relative imports alongside declared deps.
        for (const file of files.keys()) {
          if (file.startsWith(`${dir}src/`) && SOURCE.test(file) && !/\.(?:test|spec|d)\.[cm]?[jt]sx?$/.test(file)) {
            queue.push(file);
          }
        }
      }
      return;
    }
    const base = posix.join(posix.dirname(path), specifier);
    const stem = base.replace(/\.[cm]?jsx?$/, "");
    const candidates = [base, ...EXTENSIONS.flatMap((ext) => [base + ext, stem + ext, `${base}/index${ext}`])];
    const found = [...new Set(candidates)].filter((candidate) => files.has(candidate));
    if (!found.length) throw new Error();
    queue.push(...found);
  }
  const workspace = new Map();
  for (const path of files.keys()) {
    if (!/^(?:(?:apps|infra|packages|plugins)\/[^/]+)\/package\.json$/.test(path)) continue;
    const manifest = JSON.parse(read(path));
    if (manifest.name) workspace.set(manifest.name, posix.dirname(path) + "/");
  }
  for (const specifier of classEntries(read(CONFIG), read(ENTRY))) follow(ENTRY, specifier);
  const units = new Set([GATEWAY]);
  while (queue.length) {
    const path = queue.pop();
    if (reached.has(path)) continue;
    reached.add(path);
    const unit = path.match(/^(?:apps|infra|packages|plugins)\/[^/]+/)?.[0];
    if (unit) units.add(unit);
    const source = read(path);
    if (SOURCE.test(path)) for (const specifier of imports(source)) follow(path, specifier);
  }
  return (path) => reached.has(path) || [...prefixes].some((dir) => path.startsWith(dir)) ||
    [...units].some((unit) => path.startsWith(unit + "/") &&
      /^(?:package\.json|\.npmrc|(?:tsconfig|jsconfig)[^/]*\.json)$/.test(path.slice(unit.length + 1)));
}

export function classifyDurableObjectChanges({ base, head, root = process.cwd() }) {
  const isolate = (reason, matched = []) => ({ isolated: true, reason, matched });
  try {
    if (![base, head].every((revision) => /^[a-f0-9]{40}$/.test(revision ?? ""))) throw new Error();
    const git = (...args) => execFileSync("git", args, {
      cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    });
    const changed = git("diff", "--name-only", "--no-renames", "-z", base, head, "--").split("\0").filter(Boolean);
    const inputs = changed.filter(globalInput);
    if (inputs.length) return isolate("Durable Object configuration or build inputs changed", inputs);
    if (changed.length) {
      const blobs = new Map();
      const before = graph(git, base, blobs);
      const after = graph(git, head, blobs);
      const matched = changed.filter((path) => before(path) || after(path));
      if (matched.length) return isolate("Durable Object code or a dependency changed", matched);
    }
    return { isolated: false, reason: "No Durable Object code or build input changed", matched: [] };
  } catch {
    return isolate("Could not prove Durable Object code and build inputs are unchanged");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [, , base, head] = process.argv;
  console.log(JSON.stringify(classifyDurableObjectChanges({ base, head })));
}

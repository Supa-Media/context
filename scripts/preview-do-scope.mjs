#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createRequire, isBuiltin } from "node:module";
import { posix } from "node:path";
import { pathToFileURL } from "node:url";

const GATEWAY = "apps/mcp";
const CONFIG = `${GATEWAY}/wrangler.toml`;
const ENTRY = `${GATEWAY}/src/index.js`;
const SOURCE = /\.[cm]?[jt]sx?$/;
const EXTENSIONS = [".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".tsx", ".jsx", ".json"];

const packageInput = /(?:^|\/)(?:package\.json|\.npmrc|(?:tsconfig|jsconfig)[^/]*\.json)$/;

const globalInput = (path) =>
  path === ENTRY || path === CONFIG ||
  /^(?:package\.json|pnpm-(?:lock|workspace)\.yaml|\.npmrc|\.pnpmfile\.[cm]?js|tsconfig[^/]*\.json|turbo\.json)$/.test(path) ||
  /^(?:patches\/|packages\/(?:sandbox|emulators)\/|\.github\/(?:actions\/|workflows\/[^/]*preview))/.test(path) ||
  /^scripts\/.*(?:preview|tex-preview)/.test(path) ||
  path.startsWith(`${GATEWAY}/`) && (packageInput.test(path) || path.startsWith(`${GATEWAY}/wasm/`));

const loadTrustedModule = createRequire(import.meta.url);

/** Whether an expression is one of `names`, inside any parentheses or TypeScript casts, which a bundler removes. */
function isNamed(ts, node, ...names) {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node)) node = node.expression;
  return ts.isIdentifier(node) && names.includes(node.text);
}

/**
 * Whether this `require` is only a name: a property (`{ require: [...] }`, `args.require`), or a value a parameter
 * or a destructuring declares (`const { require } = args`). Neither is Node's loader. A plain
 * `const require = createRequire(...)` is a loader, so it is not covered here and stays unproven. So is
 * `module.require`, which a bundler follows like `require`, and `globalThis.require`.
 */
function onlyAName(ts, node) {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return !isNamed(ts, parent.expression, "module", "globalThis");
  if ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent)) && parent.name === node) return true;
  if (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) return true;
  if (ts.isParameter(parent) && parent.name === node) return true;
  const binds = (name, destructured) => ts.isIdentifier(name)
    ? destructured && name.text === "require"
    : name.elements.some((element) => ts.isBindingElement(element) && binds(element.name, true));
  // A plain `const require = ...` in a nearer scope may be a loader: stop there, unproven.
  for (let scope = parent, from = node; scope; from = scope, scope = scope.parent) {
    if (ts.isBlock(scope) || ts.isSourceFile(scope)) {
      // A `declare` is erased, so it shadows nothing.
      const names = scope.statements.filter((statement) => ts.isVariableStatement(statement) &&
        !statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword))
        .flatMap((statement) => statement.declarationList.declarations.map((declaration) => declaration.name));
      if (names.some((name) => ts.isIdentifier(name) && name.text === "require")) return false;
      if (names.some((name) => binds(name, false))) return true;
    }
    // Only the body sees the parameters: a computed method name runs outside them.
    if (ts.isFunctionLike(scope) && scope.body === from && scope.parameters.some((parameter) => binds(parameter.name, true))) return true;
  }
  return false;
}

function imports(ts, path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) throw new Error();
  const specifiers = [];
  function add(value) {
    if (!value || !ts.isStringLiteralLike(value)) throw new Error();
    specifiers.push(value.text);
  }
  function unwrap(node) {
    while (ts.isParenthesizedExpression(node)) node = node.expression;
    return node;
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) add(node.moduleSpecifier);
    } else if (ts.isExternalModuleReference(node)) {
      add(node.expression);
    } else if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression);
      if (callee.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0]);
      if (ts.isPropertyAccessExpression(callee) && ts.isMetaProperty(callee.expression)) throw new Error();
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "URL") {
      const [target, base] = node.arguments ?? [];
      if (base && ts.isPropertyAccessExpression(base) && ts.isMetaProperty(base.expression) && base.name.text === "url") add(target);
    } else if (ts.isElementAccessExpression(node) && isNamed(ts, node.expression, "module")) {
      // `module["require"]`, or a computed key that could be it.
      const key = unwrap(node.argumentExpression);
      if (!ts.isStringLiteralLike(key) || key.text === "require") throw new Error();
    } else if (ts.isIdentifier(node) && node.text === "require" && !onlyAName(ts, node)) {
      let callee = node;
      while (ts.isParenthesizedExpression(callee.parent)) callee = callee.parent;
      const access = callee.parent;
      if (ts.isPropertyAccessExpression(access) && access.expression === callee && access.name.text === "resolve") callee = access;
      const call = callee.parent;
      if (!ts.isCallExpression(call) || call.expression !== callee) throw new Error();
      add(call.arguments[0]);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return specifiers;
}

function graph(ts, git, revision, blobs) {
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
  function packageManifest(path) {
    for (let dir = posix.dirname(path); ; dir = posix.dirname(dir)) {
      const manifest = posix.join(dir, "package.json");
      if (files.has(manifest)) return manifest;
      if (dir === ".") return undefined;
    }
  }
  const dependencies = (manifest) => ({
    ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies, ...manifest.devDependencies,
  });
  function follow(path, specifier) {
    if (specifier.startsWith("#")) {
      const manifest = packageManifest(path);
      const conditions = JSON.parse(read(manifest)).imports?.[specifier];
      const targets = typeof conditions === "string" ? [conditions] : Object.values(conditions ?? {});
      if (!targets.length || targets.some((target) => typeof target !== "string" || !target.startsWith("./"))) throw new Error();
      reached.add(manifest);
      for (const target of targets) follow(manifest, target);
      return;
    }
    if (!specifier.startsWith(".")) {
      if (isBuiltin(specifier) || specifier.startsWith("cloudflare:")) return;
      if (!/^(?:@[\w.-]+\/)?[\w.-]+(?:\/[\w./-]+)?$/.test(specifier)) throw new Error();
      const name = specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
      const dir = workspace.get(name);
      if (!dir) {
        const manifest = packageManifest(path);
        if (!manifest) throw new Error();
        reached.add(manifest);
        const version = dependencies(JSON.parse(read(manifest)))[name];
        if (typeof version !== "string" || /^(?:link|file|portal|workspace):/.test(version)) throw new Error();
        return;
      }
      if (prefixes.has(dir)) return;
      prefixes.add(dir);
      const manifest = `${dir}package.json`;
      for (const dep of Object.keys(dependencies(JSON.parse(read(manifest))))) follow(manifest, dep);
      // Conditional exports and package entrypoints can select files anywhere
      // in a workspace package. Track its files and follow their source edges.
      for (const file of files.keys()) {
        if (file.startsWith(dir) && SOURCE.test(file) && !/\.(?:test|spec|d)\.[cm]?[jt]sx?$/.test(file)) queue.push(file);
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
    if (!manifest.name) continue;
    if (workspace.has(manifest.name)) throw new Error();
    workspace.set(manifest.name, posix.dirname(path) + "/");
  }
  const config = read(CONFIG);
  // The gateway entry point also runs initialization shared with its objects.
  // Unknown build directives require a new dependency analysis.
  const mains = [...config.matchAll(/^\s*main\s*=\s*["']([^"']+)["']/gm)];
  if (mains.length !== 1 || mains[0][1] !== "src/index.js" ||
      /^\s*(?:\[\s*(?:build|alias)\b|(?:build|alias|base_dir)\s*=)/m.test(config)) throw new Error();
  queue.push(ENTRY);
  const units = new Set([GATEWAY]);
  while (queue.length) {
    const path = queue.pop();
    if (reached.has(path)) continue;
    reached.add(path);
    const unit = path.match(/^(?:apps|infra|packages|plugins)\/[^/]+/)?.[0];
    if (unit) units.add(unit);
    const source = read(path);
    if (SOURCE.test(path)) for (const specifier of imports(ts, path, source)) follow(path, specifier);
  }
  return (path) => reached.has(path) || [...prefixes].some((dir) => path.startsWith(dir)) ||
    [...units].some((unit) => path.startsWith(unit + "/") &&
      packageInput.test(path.slice(unit.length + 1)));
}

export function classifyDurableObjectChanges({ deployedSha, head, root = process.cwd() }) {
  const isolate = (reason, matched = []) => ({ isolated: true, reason, matched });
  try {
    if (![deployedSha, head].every((revision) => /^[a-f0-9]{40}$/.test(revision ?? ""))) throw new Error();
    const git = (...args) => execFileSync("git", ["--no-replace-objects", ...args], {
      cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    });
    // The caller must use an independently verified deployment commit. A PR
    // base or main's tip does not establish what the shared host is running.
    for (const sha of [deployedSha, head]) {
      if (git("cat-file", "-t", sha).trim() !== "commit") throw new Error();
    }
    const changed = git("diff", "--name-only", "--no-renames", "-z", deployedSha, head, "--").split("\0").filter(Boolean);
    const inputs = changed.filter(globalInput);
    if (inputs.length) return isolate("Durable Object configuration or build inputs changed", inputs);
    const ts = loadTrustedModule("typescript");
    const blobs = new Map();
    const before = graph(ts, git, deployedSha, blobs);
    const after = deployedSha === head ? before : graph(ts, git, head, blobs);
    const matched = changed.filter((path) => before(path) || after(path));
    if (matched.length) return isolate("Durable Object code or a dependency changed", matched);
    return { isolated: false, reason: "No Durable Object code or build input changed", matched: [] };
  } catch {
    return isolate("Could not prove Durable Object code and build inputs are unchanged");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [, , deployedSha, head] = process.argv;
  console.log(JSON.stringify(classifyDurableObjectChanges({ deployedSha, head })));
}

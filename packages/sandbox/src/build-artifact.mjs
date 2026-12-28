#!/usr/bin/env node

/**
 * The hand-off between a preview's two halves (docs/preview-sandbox.md, "Two halves").
 *
 * preview-build.yml runs the branch's own code with no secret at all: it installs with --ignore-scripts,
 * bundles each Worker with `wrangler deploy --dry-run --outdir` and exports the web app, and uploads the
 * result as the `preview-build` artifact. Hosts it cannot know without a key (the Convex deployment, the
 * workers.dev subdomain) are built in as PLACEHOLDERS.
 *
 * deploy-preview.yml runs main's copy of this script, never the branch's, while it holds the keys:
 *
 *   node packages/sandbox/src/build-artifact.mjs stage <artifactDir>
 *       Refuses anything but the expected layout (regular files only, no symlinks, no hidden or traversing
 *       names, a size cap, a build.json for the commit being deployed), then copies each part to the place
 *       main's Wrangler configs expect it. Writes `web=` to GITHUB_OUTPUT.
 *   node packages/sandbox/src/build-artifact.mjs fill
 *       Replaces each placeholder with the preview's real origin (PREVIEW_CONVEX_URL, PREVIEW_MCP_ORIGIN,
 *       PREVIEW_ROUTER_ORIGIN, EMULATORS_ORIGIN) in the staged files, and fails if any placeholder is left.
 *
 *   node packages/sandbox/src/build-artifact.mjs convex-json <branchDir>
 *       The branch's convex.json, read as data before main's Convex CLI deploys the branch's functions from
 *       that directory: only the keys this repository uses, and the functions directory is apps/convex.
 *   node packages/sandbox/src/build-artifact.mjs tex-contract <branchDir>
 *       Prints the branch's tex-contract version, counted from its git history by main's scripts/tex-contract.mjs. A
 *       branch from before versions were counted still carries its own in scripts/tex-contract/package.json.
 *
 * None of these runs, imports or evaluates anything from the artifact: its files are bytes to copy and
 * text to substitute. Problems name a file or a check, never an origin, because the hosts name the account.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { contractVersion } from "../../../scripts/tex-contract.mjs";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));

/** The marker every placeholder carries; any byte sequence holding it after `fill` fails the deploy. */
export const PLACEHOLDER_MARK = "ctxph-";

/** What the keyless build bakes in, and which environment variable `fill` replaces it with. */
export const PLACEHOLDERS = {
  "https://ctxph-convex.invalid": "PREVIEW_CONVEX_URL",
  "https://ctxph-mcp.invalid": "PREVIEW_MCP_ORIGIN",
  "https://ctxph-router.invalid": "PREVIEW_ROUTER_ORIGIN",
  "https://ctxph-emulators.invalid": "EMULATORS_ORIGIN",
};

/** Each part of the artifact, where it is staged in main's checkout, and its entry file. */
export const PARTS = {
  mcp: { to: "apps/mcp/.preview-build", entry: "index.js", required: true },
  emulators: { to: "packages/emulators/.preview-build", entry: "worker.js", required: true },
  router: { to: "infra/router/.preview-build", entry: "index.js", required: true },
  web: { to: "apps/mobile/dist", entry: "index.html", required: false },
};

/** A name segment the stage accepts: not . or .., no .env or .dev.vars file, a conservative character set. */
const SEGMENT = /^(?!\.{1,2}$)(?!\.env)(?!\.dev\.vars)[A-Za-z0-9_.@+()[\]~-]+$/;
const MAX_BYTES = 400 * 1024 * 1024;
const TEXT_FILE = /\.(?:js|mjs|cjs|html|json|css|map|txt|webmanifest|svg)$/i;
const ORIGIN = /^https:\/\/[a-z0-9.-]+(?::[0-9]+)?$/;

/** Every file under dir, as relative paths, refusing anything that is not a plain file or directory. */
export function listFiles(dir) {
  const files = [];
  const problems = [];
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      const rel = relative(dir, path);
      if (!SEGMENT.test(name)) {
        problems.push(`${rel.split(sep).join("/")}: a name the preview build never makes`);
        continue;
      }
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) problems.push(`${rel.split(sep).join("/")}: a symbolic link`);
      else if (stat.isDirectory()) walk(path);
      else if (stat.isFile()) files.push({ rel: rel.split(sep).join("/"), size: stat.size });
      else problems.push(`${rel.split(sep).join("/")}: not a regular file`);
    }
  };
  walk(dir);
  return { files, problems };
}

/** Problems with an unpacked artifact, before anything is copied. */
export function artifactProblems(dir, { sha }) {
  if (!existsSync(dir)) return ["the preview-build artifact is missing"];
  const { files, problems } = listFiles(dir);
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > MAX_BYTES) problems.push("the artifact is larger than a preview build ever is");
  for (const file of files) {
    const top = file.rel.split("/")[0];
    if (file.rel === "build.json") continue;
    if (!(top in PARTS) || file.rel === top) problems.push(`${file.rel}: outside the parts a preview build makes`);
  }
  for (const [id, part] of Object.entries(PARTS)) {
    const has = files.some((file) => file.rel === `${id}/${part.entry}`);
    const any = files.some((file) => file.rel.startsWith(`${id}/`));
    if (part.required && !has) problems.push(`${id}/${part.entry} is missing`);
    if (!part.required && any && !has) problems.push(`${id}/ has no ${part.entry}`);
  }
  let meta = null;
  try {
    meta = JSON.parse(readFileSync(join(dir, "build.json"), "utf8"));
  } catch {
    problems.push("build.json is missing or not JSON");
  }
  if (meta !== null) {
    if (typeof meta !== "object" || Array.isArray(meta) || meta === null) problems.push("build.json is not an object");
    else if (meta.sha !== sha) problems.push("build.json names another commit than the one being deployed");
  }
  return problems;
}

/** Copies each part into main's checkout. Returns whether the web export is present. */
export function stage(dir, root = REPO) {
  let web = false;
  for (const [id, part] of Object.entries(PARTS)) {
    const from = join(dir, id);
    const to = join(root, part.to);
    rmSync(to, { recursive: true, force: true });
    if (!existsSync(from)) continue;
    if (id === "web") web = true;
    for (const file of listFiles(from).files) {
      const target = join(to, file.rel);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(from, file.rel), target);
    }
  }
  return { web };
}

/** Replaces the placeholders in every staged text file, then checks no placeholder is left in any file. */
export function fill(env, root = REPO) {
  const problems = [];
  const values = {};
  for (const [placeholder, name] of Object.entries(PLACEHOLDERS)) {
    const value = env[name];
    if (typeof value !== "string" || !ORIGIN.test(value.replace(/\/$/, ""))) problems.push(`${name} is not an https origin`);
    else values[placeholder] = value.replace(/\/$/, "");
  }
  if (problems.length > 0) return problems;
  for (const part of Object.values(PARTS)) {
    const dir = join(root, part.to);
    if (!existsSync(dir)) continue;
    for (const file of listFiles(dir).files) {
      const path = join(dir, file.rel);
      if (TEXT_FILE.test(file.rel)) {
        const text = readFileSync(path, "utf8");
        let next = text;
        for (const [placeholder, value] of Object.entries(values)) next = next.split(placeholder).join(value);
        if (next !== text) writeFileSync(path, next);
      }
      if (readFileSync(path).includes(PLACEHOLDER_MARK)) problems.push(`${part.to}/${file.rel}: a placeholder was left after filling`);
    }
  }
  return problems;
}

/** Keys convex.json may hold for the deploy to read it; anything else could point the CLI elsewhere. */
const CONVEX_JSON_KEYS = new Set(["$schema", "functions", "node", "codegen", "generateCommonJSApi"]);
const CONVEX_NODE_KEYS = new Set(["externalPackages", "nodeVersion"]);

/** Problems with a branch's convex.json text. */
export function convexJsonProblems(text) {
  let config;
  try {
    config = JSON.parse(text);
  } catch {
    return ["convex.json is not JSON"];
  }
  if (config === null || typeof config !== "object" || Array.isArray(config)) return ["convex.json is not an object"];
  const problems = [];
  for (const key of Object.keys(config)) if (!CONVEX_JSON_KEYS.has(key)) problems.push(`convex.json names "${key}", which the preview deploy does not read`);
  if (config.functions !== "apps/convex") problems.push('convex.json "functions" must be apps/convex');
  if (config.node !== undefined) {
    if (config.node === null || typeof config.node !== "object" || Array.isArray(config.node)) problems.push('convex.json "node" is not an object');
    else for (const key of Object.keys(config.node)) if (!CONVEX_NODE_KEYS.has(key)) problems.push(`convex.json names node.${key}, which the preview deploy does not read`);
  }
  return problems;
}

/** The branch's tex-contract version, or null when it is not a plain version. */
export function texContractVersion(text) {
  try {
    const version = JSON.parse(text)?.version;
    return typeof version === "string" && /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(version) ? version : null;
  } catch {
    return null;
  }
}

function main(argv) {
  const [command, dir] = argv;
  if (command === "stage") {
    const sha = process.env.HEAD_SHA ?? "";
    if (!/^[0-9a-f]{40}$/.test(sha) || !dir) {
      process.stderr.write("usage: HEAD_SHA=<sha> build-artifact.mjs stage <artifactDir>\n");
      return 2;
    }
    const problems = artifactProblems(dir, { sha });
    for (const problem of problems) process.stderr.write(`preview-build artifact: ${problem}\n`);
    if (problems.length > 0) return 1;
    const { web } = stage(dir);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `web=${web}\n`);
    process.stdout.write(`staged the preview build (web export: ${web ? "yes" : "no"})\n`);
    return 0;
  }
  if (command === "fill") {
    const problems = fill(process.env);
    for (const problem of problems) process.stderr.write(`preview-build fill: ${problem}\n`);
    return problems.length > 0 ? 1 : 0;
  }
  if (command === "convex-json" && dir) {
    const problems = convexJsonProblems(readFileSync(join(dir, "convex.json"), "utf8"));
    for (const problem of problems) process.stderr.write(`${problem}\n`);
    return problems.length > 0 ? 1 : 0;
  }
  if (command === "tex-contract" && dir) {
    const carried = texContractVersion(readFileSync(join(dir, "scripts/tex-contract/package.json"), "utf8"));
    const version = carried === "0.0.0" ? contractVersion(dir) : carried;
    if (version === null) {
      process.stderr.write("scripts/tex-contract/package.json has no plain version\n");
      return 1;
    }
    process.stdout.write(`${version}\n`);
    return 0;
  }
  process.stderr.write("usage: build-artifact.mjs stage <artifactDir> | fill | convex-json <dir> | tex-contract <dir>\n");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}

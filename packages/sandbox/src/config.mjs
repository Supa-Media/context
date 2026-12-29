#!/usr/bin/env node

/**
 * Renders and checks the per-pull-request preview configs.
 *
 * Two committed Wrangler configs (apps/mcp/wrangler.toml and
 * infra/router/wrangler.jsonc) each carry an `env.preview` section written with two placeholders:
 * `__PREVIEW__` becomes `pr<N>` and `__WORKERS_DEV__` becomes the account's workers.dev subdomain.
 * This script renders a copy of each beside its original, so relative paths still resolve, and then
 * checks that the rendered preview section names no production identifier. Once the gateway's has passed, the render
 * adds the preview's own `https://pr<N>.preview.context.lc` to its accepted origins, which a branch may not do.
 *
 * The subdomain is an account identifier, so it is never committed and never printed. Problems name
 * the check that failed, never the value that failed it.
 *
 *   node packages/sandbox/src/config.mjs render --pr <N> --subdomain <SUB> [--only mcp,router] [--source-root <DIR>]
 *   node packages/sandbox/src/config.mjs check --pr <N> [--only mcp,router]
 *
 * `--source-root` is the preview deploy (deploy-preview.yml): the configs are read, as text, from the pull
 * request's branch checked out at DIR, and rendered into this checkout, which is main's. The emulators config
 * is copied and checked the same way. Every rendered file must pass `deployKeyProblems`: the deploy uploads a bundle the
 * keyless build made (`wrangler deploy <bundle> --no-bundle`), so a branch's config may not name a build
 * command, a container image or any key that makes Wrangler read files from the runner.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));

export const PLACEHOLDER_PREVIEW = "__PREVIEW__";
export const PLACEHOLDER_WORKERS_DEV = "__WORKERS_DEV__";

// The same shape as the preview name `pr<N>` in apps/convex/functions/lib/previewDeployment.ts: a positive
// whole number with no leading zero and at most seven digits.
export const PR_PATTERN = /^[1-9][0-9]{0,6}$/;
// A workers.dev subdomain label: lowercase letters, digits and interior hyphens, at most 63 characters.
export const SUBDOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The two configs (the Tex Worker's is Supa-Media/tex's), their rendered copies (gitignored) and the file type each one is. */
export const SOURCES = [
  { id: "mcp", kind: "toml", source: "apps/mcp/wrangler.toml", rendered: "apps/mcp/wrangler.preview.toml" },
  { id: "router", kind: "jsonc", source: "infra/router/wrangler.jsonc", rendered: "infra/router/wrangler.preview.jsonc" },
];

/**
 * Deploy-only configs: copied from the branch with no placeholder to render.
 * These are separate from SOURCES, whose sections the resource census reads.
 */
export const DEPLOY_ONLY_SOURCES = [
  { id: "emulators", kind: "jsonc", source: "packages/emulators/wrangler.jsonc", rendered: "packages/emulators/wrangler.preview.jsonc" },
];

/** The one Static Assets directory a preview Worker may upload: the web export the keyless build made. */
export const PREVIEW_ASSETS_DIRECTORY = "../../apps/mobile/dist";

/**
 * Keys a deployed preview config may not hold at any depth, because Wrangler would run something or read
 * files from the runner while the deploy holds the Cloudflare token: `build` runs a command, `containers`
 * builds an image, and the others pull files into the upload from wherever they point.
 */
export const DEPLOY_FORBIDDEN_KEYS = [
  "build",
  "containers",
  "base_dir",
  "find_additional_modules",
  "site",
  "legacy_assets",
  "wasm_modules",
  "text_blobs",
  "data_blobs",
  "python_modules",
  "unsafe",
  "tsconfig",
  "transferred_classes",
];

/** The only Workers a preview section may bind to, given its pull request number. */
function allowedServices(name) {
  return new Set([
    `context-mcp-${name}`,
    `context-agent-${name}`,
  ]);
}

/** Bindings a preview must never declare, at any depth (JSON) or as a table header or key (TOML). */
const FORBIDDEN_BINDING_KEYS = ["vectorize", "d1_databases", "r2_buckets"];

function validPr(pr) {
  const text = String(pr);
  if (!PR_PATTERN.test(text)) throw new Error("--pr must be a positive whole number (no leading zero, at most seven digits)");
  return text;
}

function previewName(pr) {
  return `pr${validPr(pr)}`;
}

/**
 * Replaces the two placeholders. Throws on a malformed pr or subdomain, and the message never includes
 * the subdomain value.
 */
export function renderConfig(text, { pr, subdomain }) {
  const name = previewName(pr);
  if (typeof subdomain !== "string" || !SUBDOMAIN_PATTERN.test(subdomain)) {
    throw new Error("--subdomain must be a workers.dev subdomain label (lowercase letters, digits and hyphens)");
  }
  return text.split(PLACEHOLDER_PREVIEW).join(name).split(PLACEHOLDER_WORKERS_DEV).join(`${subdomain}.workers.dev`);
}

/**
 * Removes // and block comments from JSONC. Only text outside string literals is touched, because the
 * configs hold URLs such as "https://...", and a slash pair inside a string is not a comment.
 */
export function stripJsonComments(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      if (ch === "\\") {
        out += ch + (next ?? "");
        i += 1;
        continue;
      }
      if (ch === '"') inString = false;
      out += ch;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) throw new Error("JSONC has an unterminated block comment");
      // Keep the line breaks, so JSON.parse errors still point at the right line.
      out += text.slice(i, end + 2).replace(/[^\n]/g, "");
      i = end + 1;
      continue;
    }
    out += ch;
  }
  return out;
}

/** Removes a comma that is directly followed by a closing brace or bracket, outside strings. */
function stripTrailingCommas(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") {
        out += ch + (text[i + 1] ?? "");
        i += 1;
        continue;
      }
      if (ch === '"') inString = false;
      out += ch;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      if (text[j] === "}" || text[j] === "]") continue;
    }
    out += ch;
  }
  return out;
}

/** Parses a JSONC config (comments and trailing commas allowed) into a plain object. */
export function parseJsonc(text) {
  return JSON.parse(stripTrailingCommas(stripJsonComments(text)));
}

/**
 * The `env.preview` section of a config, as text. TOML: from the first line that starts `[env.preview`
 * (or `[[env.preview.`) to the end of the file, since the section is last. JSONC: the parsed
 * `env.preview` object, re-serialised so the checks can read it. Returns "" when the section is absent.
 */
export function previewSection(text, kind) {
  if (kind === "toml") {
    const lines = text.split("\n");
    const start = lines.findIndex((line) => /^\[\[?env\.preview(?=[.\]])/.test(line));
    return start === -1 ? "" : lines.slice(start).join("\n");
  }
  if (kind === "jsonc") {
    const preview = parseJsonc(text)?.env?.preview;
    return preview === undefined ? "" : JSON.stringify(preview, null, 2);
  }
  throw new Error(`unknown config kind: ${kind}`);
}

/** Every key with one of the given names, at any depth of a parsed object. */
function keysNamed(value, names, found = []) {
  if (Array.isArray(value)) {
    for (const item of value) keysNamed(item, names, found);
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (names.includes(key)) found.push(key);
      keysNamed(child, names, found);
    }
  }
  return found;
}

/** Checks on a JSON-serialised preview section: structure, not text. */
function jsonProblems(root, name, problems) {
  for (const key of new Set(keysNamed(root, FORBIDDEN_BINDING_KEYS))) {
    problems.push(`the preview binds "${key}", which a preview must never have`);
  }
  for (const entry of root.services ?? []) {
    if (!allowedServices(name).has(entry?.service) || entry.environment !== undefined) {
      problems.push("the preview service binding must target one of its own Workers without an environment override");
    }
  }
  for (const entry of root.durable_objects?.bindings ?? []) {
    if (entry?.script_name !== undefined && entry.script_name !== `context-mcp-${name}` && entry.script_name !== `context-agent-${name}`) {
      problems.push(`the preview binds a Durable Object in "${entry.script_name}", which is not one of its own Workers`);
    }
  }
  for (const entry of root.workflows ?? []) {
    if (typeof entry?.name !== "string" || !entry.name.endsWith(`-${name}`)) {
      problems.push("a preview workflow name does not end with the preview name");
    }
  }
  const datasets = [];
  collectDatasets(root, datasets);
  for (const dataset of datasets) {
    if (typeof dataset !== "string" || !dataset.endsWith("_preview")) {
      problems.push("an Analytics Engine dataset in the preview does not end with _preview");
    }
  }
}

function collectDatasets(value, out) {
  if (Array.isArray(value)) {
    for (const item of value) collectDatasets(item, out);
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (key === "dataset") out.push(child);
      collectDatasets(child, out);
    }
  }
}

/** Checks on a TOML preview section, by its lines. */
function tomlProblems(section, name, problems) {
  for (const match of section.matchAll(/^\s*\[\[?(?:env\.preview\.)?(vectorize|d1_databases|r2_buckets)(?:\.|\])/gm)) {
    problems.push(`the preview declares "${match[1]}", which a preview must never have`);
  }
  for (const match of section.matchAll(/^\s*(vectorize|d1_databases|r2_buckets)\s*=/gm)) {
    problems.push(`the preview declares "${match[1]}", which a preview must never have`);
  }
  const services = /^\[\[env\.preview\.services\]\][^\n]*\n((?:(?!^\[)[\s\S])*)/gm;
  for (const [, block] of section.matchAll(services)) {
    const target = /^service = "([^"]*)"$/m.exec(block)?.[1];
    if (!allowedServices(name).has(target) || /^environment = /m.test(block)) {
      problems.push("the preview service binding must target one of its own Workers without an environment override");
    }
  }
  const scriptKeys = /(?:^|[\s{,.])(?:"script_name"|'script_name'|script_name)[ \t]*=/gm;
  for (const match of section.matchAll(scriptKeys)) {
    const value = section.slice(match.index + match[0].length);
    const script = /^[ \t]*"([^"\\\r\n]+)"[ \t]*(?:#|\r?$)/m.exec(value)?.[1];
    if (script !== `context-mcp-${name}` && script !== `context-agent-${name}`) {
      problems.push("the preview binds a Durable Object outside its own Workers or uses an unsupported binding declaration");
    }
  }
  for (const match of section.matchAll(/^\s*dataset\s*=\s*"([^"]*)"/gm)) {
    if (!match[1].endsWith("_preview")) {
      problems.push("an Analytics Engine dataset in the preview does not end with _preview");
    }
  }
}

/**
 * Production-identifier problems in one rendered env.preview section. Returns a list of messages, empty
 * when the section is clean. `deny` is a list of production identifiers (Convex deployment names, bucket
 * names and the like); an entry that appears anywhere in the section is a problem, and the entry itself
 * is never printed.
 */
export function configProblems(section, { pr, deny = [] } = {}) {
  const name = previewName(pr);
  if (typeof section !== "string" || section.trim() === "") {
    return ["the env.preview section is missing or empty"];
  }
  const problems = [];
  if (section.includes(PLACEHOLDER_PREVIEW) || section.includes(PLACEHOLDER_WORKERS_DEV)) {
    problems.push("a placeholder (__PREVIEW__ or __WORKERS_DEV__) was left unrendered");
  }
  if (/(?<![A-Za-z0-9-])(?:context|tex)\.lc(?![A-Za-z0-9])/i.test(section)) {
    problems.push("the preview names a production host (context.lc or tex.lc, any subdomain)");
  }
  if (section.includes("PHOTON")) {
    problems.push("the preview names a PHOTON binding, the iMessage bridge");
  }
  if (section.includes("tex-examples")) {
    problems.push("the preview names the tex-examples index");
  }
  for (const entry of deny) {
    if (typeof entry === "string" && entry.trim() !== "" && section.includes(entry.trim())) {
      problems.push("the preview names a production identifier from PREVIEW_DENY_IDENTIFIERS");
    }
  }
  let root = null;
  try {
    root = JSON.parse(section);
  } catch {
    root = null;
  }
  if (root !== null && typeof root === "object") {
    jsonProblems(root, name, problems);
  } else {
    tomlProblems(section, name, problems);
  }
  return [...new Set(problems)];
}

/**
 * Problems that would let a branch's config make the trusted deploy run a command or upload a file from
 * the runner. JSONC is parsed and walked; TOML is read by its keys and table headers, with comments
 * dropped. A module rule's globs must stay inside the bundle's directory, and Static Assets may only be
 * the web export. Names only.
 */
export function deployKeyProblems(text, kind) {
  const problems = new Set();
  const badGlob = (glob) => typeof glob !== "string" || glob.startsWith("/") || glob.split(/[\\/]/).includes("..");
  if (kind === "jsonc") {
    let root;
    try {
      root = parseJsonc(text);
    } catch {
      return ["the config is not valid JSONC"];
    }
    for (const key of new Set(keysNamed(root, DEPLOY_FORBIDDEN_KEYS))) problems.add(`the config names "${key}", which a preview deploy refuses`);
    const walk = (value) => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (value === null || typeof value !== "object") return;
      for (const [key, child] of Object.entries(value)) {
        if (key === "rules") {
          for (const rule of Array.isArray(child) ? child : [child]) {
            for (const glob of Array.isArray(rule?.globs) ? rule.globs : [rule?.globs]) {
              if (badGlob(glob)) problems.add("a module rule's glob leaves the bundle's directory");
            }
          }
        }
        if (key === "assets" && (child === null || typeof child !== "object" || child.directory !== PREVIEW_ASSETS_DIRECTORY)) {
          problems.add(`Static Assets must be the web export (${PREVIEW_ASSETS_DIRECTORY})`);
        }
        walk(child);
      }
    };
    walk(root);
    return [...problems];
  }
  if (kind === "toml") {
    const lines = text.split("\n").map((line) => line.replace(/^\s*#.*$/, ""));
    const alternatives = DEPLOY_FORBIDDEN_KEYS.join("|");
    const header = new RegExp(`^\\s*\\[\\[?\\s*(?:[\\w"'.-]+\\.)?["']?(${alternatives})["']?\\s*(?:\\.|\\])`);
    const assignment = new RegExp(`(?:^|[\\s{,.])["']?(${alternatives})["']?\\s*=`);
    for (const line of lines) {
      const found = header.exec(line) ?? assignment.exec(line);
      if (found) problems.add(`the config names "${found[1]}", which a preview deploy refuses`);
    }
    // TOML module rules and assets are not used by the gateway; refuse them rather than parse them.
    if (lines.some((line) => /(?:^|[\s{,.\[])["']?(rules|assets)["']?\s*(=|\]|\.)/.test(line))) {
      problems.add("the TOML config names rules or assets, which a preview deploy refuses");
    }
    return [...problems];
  }
  return [`unknown config kind: ${kind}`];
}

/** Production identifiers, from PREVIEW_DENY_IDENTIFIERS (comma, space or newline separated). */
export function denyList(env = process.env) {
  return (env.PREVIEW_DENY_IDENTIFIERS ?? "").split(/[\s,]+/).filter((entry) => entry !== "");
}

/**
 * The gateway uses a restricted TOML format so the dependency-free checks see the same
 * service declarations Wrangler does. In particular, reject quoted and dotted assignment
 * keys, escaped strings, multiline values, and inline tables.
 */
function gatewayTomlProblems(text) {
  if (text.split(/\r?\n/).some(line => !line.trimStart().startsWith("#") && /\b(?:POOL_AUTH|POOL_CONVERTED|PREVIEW_POOL|PREVIEW_PRESENCE|PREVIEW_OBJECTS|PreviewObjects|PreviewAllObjects)\b/.test(line))) {
    return ["preview pool markers are reserved for the trusted deploy"];
  }
  const header = /^\[(?:[\w-]+(?:\.[\w-]+)*|\[[\w-]+(?:\.[\w-]+)*\])\]$/;
  const quoted = '"[^"\\\\\u0000-\u001f]*"';
  const assignment = new RegExp(`^[\\w-]+ = (?:${quoted}|true|false|[0-9]+|\\[(?:${quoted}(?:, ${quoted})*)?\\])$`);
  if (text.split(/\r?\n/).some((line) => !/^\s*(?:#.*)?$/.test(line) && !header.test(line) && !assignment.test(line))) {
    return ["the gateway config uses unsupported TOML syntax for preview service validation"];
  }
  return [];
}

/** Remove only the legacy gateway binding still carried by existing pull requests. */
export function stripLegacySiteShots(text) {
  const binding = /^\[\[env\.preview\.services\]\]\r?\nbinding = "SITE_SHOTS"\r?\nservice = "context-site-shots-staging"\r?\n(?=(?:[ \t]*(?:#[^\r\n]*)?\r?\n)*(?:\[|(?![\s\S])))/m;
  return text.replace(binding, "");
}

/**
 * A preview's gateway config without its two bindings into the Tex Worker's own objects (`TEX_CHAT` and `TEX_JOB`),
 * which pull requests opened before 2026-12-24 still carry. No code in the gateway reads either: Tex's Worker reaches
 * its chats and jobs itself. A binding names a class, and Cloudflare refuses one whose class is gone, so while a
 * gateway bound these two a preview's Tex had to keep a Durable Object namespace for each. Without them it can run
 * every class in one (Supa-Media/tex, docs/decisions/testing/preview-environments.md). Only the preview's exact
 * blocks go; staging's and production's stay.
 */
export function stripTexObjects(text) {
  const binding = /^\[\[env\.preview\.durable_objects\.bindings\]\]\r?\nname = "(?:TEX_CHAT"\r?\nclass_name = "TexChat|TEX_JOB"\r?\nclass_name = "TexJob)"\r?\nscript_name = "context-agent-__PREVIEW__"\r?\n(?=(?:[ \t]*(?:#[^\r\n]*)?\r?\n)*(?:\[|(?![\s\S])))/gm;
  return text.replace(binding, "");
}

/** Where the one `ALLOWED_ORIGINS` line of the one `[env.preview.vars]` table is, or -1 when there isn't exactly one. */
function previewOriginsLine(lines) {
  const start = lines.indexOf("[env.preview.vars]");
  if (start === -1 || lines.indexOf("[env.preview.vars]", start + 1) !== -1) return -1;
  const next = lines.findIndex((line, index) => index > start && /^\s*\[/.test(line));
  const found = lines.flatMap((line, index) =>
    index > start && (next === -1 || index < next) && /^\s*ALLOWED_ORIGINS\b/.test(line) ? [index] : []);
  return found.length === 1 ? found[0] : -1;
}

/** A preview gateway's accepted origins: its workers.dev address alone, and the same line with its second address. */
function previewOriginLines(pr, subdomain) {
  const name = previewName(pr);
  const own = `https://context-router-${name}.${subdomain}.workers.dev`;
  return { own: `ALLOWED_ORIGINS = "${own}"`, both: `ALLOWED_ORIGINS = "${own} https://${name}.preview.context.lc"` };
}

/**
 * Adds the preview's second address, `https://pr<N>.preview.context.lc` (deploy-preview.yml attaches it to the
 * router), to the origins its gateway accepts. Only for a config that already passed `renderedProblems`, and only
 * when its list is exactly the preview's own workers.dev address; any other list is left as it is.
 */
function addPreviewAddress(text, { pr, subdomain }) {
  const lines = text.split("\n");
  const index = previewOriginsLine(lines);
  const { own, both } = previewOriginLines(pr, subdomain);
  if (index === -1 || lines[index] !== own) return text;
  lines[index] = both;
  return lines.join("\n");
}

/** A finished config without the address `addPreviewAddress` wrote. Anything but that one whole line stays, to be refused. */
function withoutPreviewAddress(text, pr) {
  const lines = text.split("\n");
  const index = previewOriginsLine(lines);
  if (index === -1) return text;
  const subdomain = /^ALLOWED_ORIGINS = "https:\/\/context-router-pr\d+\.([a-z0-9-]+)\.workers\.dev /.exec(lines[index])?.[1];
  if (subdomain === undefined || !SUBDOMAIN_PATTERN.test(subdomain)) return text;
  const { own, both } = previewOriginLines(pr, subdomain);
  if (lines[index] !== both) return text;
  lines[index] = own;
  return lines.join("\n");
}

/**
 * One branch config, rendered and checked. `problems` is about the branch's own text, and the preview's second
 * address is added only when there are none.
 */
export function renderSource(source, raw, { pr, subdomain, deny = [] }) {
  const gateway = source.id === "mcp";
  const text = renderConfig(gateway ? stripTexObjects(stripLegacySiteShots(raw)) : raw, { pr, subdomain });
  const problems = [...renderedProblems(text, source.kind, { pr, deny }), ...deployKeyProblems(text, source.kind)];
  return { text: gateway && problems.length === 0 ? addPreviewAddress(text, { pr, subdomain }) : text, problems };
}

/**
 * Problems for one rendered file's text, including any placeholder left anywhere in the file. `finished` is for
 * code that reads the file the trusted render wrote, which may hold the preview's second address. Never pass it for a
 * branch's config: a branch can write that same line, and the text alone can't show who did.
 */
export function renderedProblems(rendered, kind, { pr, deny = [], finished = false }) {
  const text = finished && kind === "toml" ? withoutPreviewAddress(rendered, pr) : rendered;
  const problems = kind === "toml" ? gatewayTomlProblems(text) : [];
  problems.push(...configProblems(previewSection(text.replace(/\r\n/g, "\n"), kind), { pr, deny }));
  if (text.includes(PLACEHOLDER_PREVIEW) || text.includes(PLACEHOLDER_WORKERS_DEV)) {
    problems.push("a placeholder (__PREVIEW__ or __WORKERS_DEV__) was left unrendered in the file");
  }
  return [...new Set(problems)];
}

/** The emulator is disposable and defines its own Durable Object. */
export function deployOnlyConfigProblems(text, options) {
  const problems = deployKeyProblems(text, "jsonc");
  if (problems.length) return problems;
  const preview = parseJsonc(text)?.env?.preview;
  if (!preview || typeof preview !== "object" || Array.isArray(preview)) return ["the env.preview section is missing or invalid"];
  const bindings = preview.durable_objects?.bindings;
  if (!Array.isArray(bindings) || bindings.some((entry) => !entry || "script_name" in Object(entry) || "environment" in Object(entry))) {
    problems.push("the emulators preview must define its own Durable Object");
  }
  return [...problems, ...configProblems(JSON.stringify(preview), options)];
}

/**
 * SUPA-432 route 2 (brief section 4b): the emulators Worker's generated preview config carries no binding to the
 * preview runner unless the pull request carries `preview-runner`. A checked-in config or a branch's config that
 * already declares one is refused: a binding to a Worker that does not exist breaks other previews.
 */
export function withPreviewRunnerBinding(text, { pr, labelled } = {}) {
  const root = parseJsonc(text);
  const preview = root?.env?.preview;
  if (!preview || typeof preview !== "object" || Array.isArray(preview)) throw new Error("the emulators env.preview section is missing");
  for (const services of [root.services, preview.services]) {
    if (Array.isArray(services) && services.some((entry) => entry?.binding === "PREVIEW_RUNNER" || /^context-bot-runner-pr\d+$/.test(String(entry?.service ?? "")))) {
      throw new Error("the emulators config must not declare a preview runner binding");
    }
  }
  if (!labelled) return text;
  if (!PR_PATTERN.test(String(pr))) throw new Error("--pr must be a positive whole number");
  const name = `pr${pr}`;
  preview.services = [...(Array.isArray(preview.services) ? preview.services : []), { binding: "PREVIEW_RUNNER", service: `context-bot-runner-${name}` }];
  return JSON.stringify(root, null, 2) + "\n";
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i];
    const value = rest[i + 1];
    if (!key?.startsWith("--") || value === undefined || value.startsWith("--")) {
      throw new Error(`expected --name value pairs, got "${key ?? ""}"`);
    }
    options[key.slice(2)] = value;
  }
  return { command, options };
}

function selectSources(only) {
  if (only === undefined) return SOURCES;
  const wanted = only.split(",").map((id) => id.trim()).filter(Boolean);
  const unknown = wanted.filter((id) => !SOURCES.some((source) => source.id === id));
  if (unknown.length > 0) throw new Error(`--only names an unknown config (use mcp, router)`);
  return SOURCES.filter((source) => wanted.includes(source.id));
}

function usage() {
  return "usage: config.mjs render --pr <N> --subdomain <SUB> [--only mcp,router] [--source-root <DIR>]\n"
    + "       config.mjs check --pr <N> [--only mcp,router]\n";
}

function main(argv) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${error.message}\n${usage()}`);
    return 2;
  }
  const { command, options } = parsed;
  if (command !== "render" && command !== "check") {
    process.stderr.write(usage());
    return 2;
  }
  let sources;
  try {
    validPr(options.pr);
    sources = selectSources(options.only);
    if (command === "render" && !SUBDOMAIN_PATTERN.test(options.subdomain ?? "")) {
      throw new Error("--subdomain must be a workers.dev subdomain label (lowercase letters, digits and hyphens)");
    }
  } catch (error) {
    process.stderr.write(`${error.message}\n${usage()}`);
    return 2;
  }
  const deny = denyList();
  const writtenPaths = [];
  let failed = false;
  const root = options["source-root"] === undefined ? REPO : `${options["source-root"].replace(/\/$/, "")}/`;
  const deployOnly = command === "render" && options["source-root"] !== undefined && options.only === undefined ? DEPLOY_ONLY_SOURCES : [];
  for (const source of deployOnly) {
    const sourcePath = `${root}${source.source}`;
    const problems = [];
    if (!existsSync(sourcePath)) {
      problems.push(`${source.source} is missing`);
    } else {
      const text = readFileSync(sourcePath, "utf8");
      problems.push(...deployOnlyConfigProblems(text, { pr: options.pr, deny }));
      let output = text;
      if (source.id === "emulators") {
        try {
          output = withPreviewRunnerBinding(text, { pr: options.pr, labelled: options["preview-runner"] === "yes" });
        } catch (error) {
          problems.push(error.message);
        }
      }
      if (problems.length === 0) {
        writeFileSync(`${REPO}${source.rendered}`, output);
        writtenPaths.push(source.rendered);
      }
    }
    for (const problem of problems) {
      failed = true;
      process.stderr.write(`${source.id}: ${problem}\n`);
    }
  }
  for (const source of sources) {
    const problems = [];
    if (command === "render") {
      const sourcePath = `${root}${source.source}`;
      if (!existsSync(sourcePath)) {
        problems.push(`${source.source} is missing`);
      } else {
        const raw = readFileSync(sourcePath, "utf8");
        const rendered = renderSource(source, raw, { pr: options.pr, subdomain: options.subdomain, deny });
        problems.push(...rendered.problems);
        if (problems.length === 0) {
          writeFileSync(`${REPO}${source.rendered}`, rendered.text);
          writtenPaths.push(source.rendered);
        }
      }
    } else {
      const renderedPath = `${REPO}${source.rendered}`;
      if (!existsSync(renderedPath)) {
        problems.push(`${source.rendered} is missing; run render first`);
      } else {
        const text = readFileSync(renderedPath, "utf8");
        problems.push(...renderedProblems(text, source.kind, { pr: options.pr, deny, finished: true }));
        problems.push(...deployKeyProblems(text, source.kind));
      }
    }
    for (const problem of problems) {
      failed = true;
      process.stderr.write(`${source.id}: ${problem}\n`);
    }
  }
  for (const path of writtenPaths) process.stdout.write(`rendered ${path}\n`);
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}

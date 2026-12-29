/**
 * Trust-boundary validation for the SUPA-432 route 2 preview runner (`brief-preview-runner.md` sections 1b, 2c, 4b,
 * 5 and 7). Everything here runs in main's deploy job: the keyless build's artifact is data, and the runner's
 * wrangler config is generated from main's template plus the pull request number and the `preview-runner` label only.
 *
 * No secret is read or printed here. Names only.
 */
import { createHash } from "node:crypto";

export const PREVIEW_RUNNER_LABEL = "preview-runner";
export const PR_PATTERN = /^[1-9][0-9]{0,6}$/;

/** The exact files the keyless runner build may hand the privileged deploy job. */
export const RUNNER_ARTIFACT_FILES = ["manifest.json", "worker.js"];
/** The exact manifest fields main's validator accepts. Anything else is refused. */
export const MANIFEST_FIELDS = ["bytes", "sha256"];
export const MAX_BUNDLE_BYTES = 50 * 1024 * 1024;

/** Bindings/var allowlist for the generated preview runner config (brief section 2c). */
export const ALLOWED_SERVICE_BINDINGS = ["GATEWAY", "GITHUB_STANDIN"];
export const ALLOWED_DO_BINDINGS = ["BOT_RUNNER_DO"];

/** Vars that must be off in a preview runner: no background bot features run there. */
export const BACKGROUND_VARS = [
  "RESTART_RETRY",
  "RELIABLE_ASKS",
  "PERSON_FIRST",
  "HEAVY_LOCK",
  "HELPER_CLASSES",
  "HELPER_NOTES",
  "HELPER_MEMORY_LIMIT",
  "HUMAN_REPLY_SLOT",
  "COORDINATOR",
  "COORDINATOR_SIGNALS",
  "THREAD_MESSAGES",
  "THREAD_RESUME",
  "MID_TURN_PEOPLE",
  "KEEP_BUSY",
  "THREAD_MORE",
  "THREAD_WAITS",
  "HELPER_WORKTREES",
  "BOT_LEAVE_FULL_RUNS",
];

/** Credential-looking var names a preview runner must never carry. */
const FORBIDDEN_VAR = /(?:TOKEN|SECRET|KEY|PASSWORD|CREDENTIAL|OAUTH|GITHUB_STANDIN|GITHUB_TOKEN)/i;

/** Production identifiers a generated preview config may never name. */
const PRODUCTION_NAME = /^(?:context-bot-runner|context-bot-runner-staging|context-mcp|context-mcp-staging|context-agent|context-agent-staging|context-router|context-emulators|context-standin)$/;

export function validPr(pr) {
  const text = String(pr);
  if (!PR_PATTERN.test(text)) throw new Error("--pr must be a positive whole number (no leading zero, at most seven digits)");
  return text;
}

export const runnerName = (pr) => `context-runner-pr${validPr(pr)}`;
export const standinName = (pr) => `context-standin-pr${validPr(pr)}`;
export const gatewayName = (pr) => `context-mcp-pr${validPr(pr)}`;
export const emulatorsName = (pr) => `context-emulators-pr${validPr(pr)}`;

export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Problems with a parsed manifest object. Empty when it is exactly the allowlist. */
export function manifestProblems(manifest) {
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) return ["manifest is not an object"];
  const problems = [];
  const keys = Object.keys(manifest).sort();
  const allowed = [...MANIFEST_FIELDS].sort();
  for (const key of keys) if (!allowed.includes(key)) problems.push(`manifest has an unlisted field "${key}"`);
  for (const key of allowed) if (!keys.includes(key)) problems.push(`manifest is missing field "${key}"`);
  if (keys.length !== allowed.length) return problems;
  if (!Number.isInteger(manifest.bytes) || manifest.bytes <= 0 || manifest.bytes > MAX_BUNDLE_BYTES) {
    problems.push("manifest.bytes must be a positive whole number within the bundle limit");
  }
  if (typeof manifest.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(manifest.sha256)) {
    problems.push("manifest.sha256 must be 64 lowercase hexadecimal characters");
  }
  return problems;
}

/**
 * Validate the keyless build's runner artifact. `files` is the complete list of names in the artifact directory,
 * `manifest` the parsed manifest.json, and `bundle` the bytes of worker.js. A hash match proves transfer only; the
 * allowlist here is what makes the bytes trusted as the runner's bundle.
 */
export function validateRunnerArtifact({ files, manifest, bundle }) {
  const problems = [];
  const names = [...(files ?? [])].sort();
  if (JSON.stringify(names) !== JSON.stringify(RUNNER_ARTIFACT_FILES)) {
    for (const name of names) if (!RUNNER_ARTIFACT_FILES.includes(name)) problems.push(`artifact has an extra file "${name}"`);
    for (const name of RUNNER_ARTIFACT_FILES) if (!names.includes(name)) problems.push(`artifact is missing "${name}"`);
  }
  problems.push(...manifestProblems(manifest));
  if (!(bundle instanceof Uint8Array)) {
    problems.push("bundle bytes are missing");
    return { ok: false, problems };
  }
  if (bundle.length === 0 || bundle.length > MAX_BUNDLE_BYTES) problems.push("bundle size is outside the allowlist");
  if (manifest && typeof manifest === "object" && !Array.isArray(manifest)) {
    if (Number.isInteger(manifest.bytes) && manifest.bytes !== bundle.length) problems.push("bundle length does not match the manifest");
    if (typeof manifest.sha256 === "string" && sha256Hex(bundle) !== manifest.sha256) problems.push("bundle sha256 does not match the manifest");
  }
  return { ok: problems.length === 0, problems };
}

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

/** Problems in one generated runner preview config. Empty when it matches the allowlist exactly. */
export function previewRunnerConfigProblems(config, { pr, labelled }) {
  const prText = validPr(pr);
  const problems = [];
  if (config === null || typeof config !== "object" || Array.isArray(config)) return ["runner config is not an object"];
  const expectName = runnerName(prText);
  if (config.name !== expectName) problems.push(`runner config name must be "${expectName}"`);
  if (config.main !== "src/index.js") problems.push('runner config main must be "src/index.js"');
  if (config.workers_dev !== false) problems.push("runner preview must disable workers_dev");
  if (config.containers !== undefined) problems.push("runner preview must have no containers");
  if (config.triggers !== undefined) problems.push("runner preview must have no triggers or cron");
  if (config.routes !== undefined) problems.push("runner preview must have no routes");
  if (config.route !== undefined) problems.push("runner preview must have no route");
  if (config.build !== undefined) problems.push("runner preview must have no build command");
  if (config.assets !== undefined) problems.push("runner preview must have no assets");
  for (const key of keysNamed(config, ["containers", "routes", "route", "crons", "build", "assets"])) {
    if (typeof key === "string") problems.push(`runner preview must not contain "${key}"`);
  }
  if (!Array.isArray(config.migrations) || config.migrations.length === 0) problems.push("runner preview must carry the fixed Durable Object migrations");

  const doBindings = config.durable_objects?.bindings;
  if (!Array.isArray(doBindings) || doBindings.length !== 1 || doBindings[0]?.name !== "BOT_RUNNER_DO" || doBindings[0]?.class_name !== "BotRunnerKept") {
    problems.push("runner preview durable_objects bindings must be exactly BOT_RUNNER_DO -> BotRunnerKept");
  } else if (doBindings.some((entry) => "script_name" in Object(entry) || "environment" in Object(entry))) {
    problems.push("runner preview BOT_RUNNER_DO binding must not name another script or environment");
  }

  const services = Array.isArray(config.services) ? config.services : [];
  for (const entry of services) {
    if (entry === null || typeof entry !== "object") {
      problems.push("runner preview has a malformed service binding");
      continue;
    }
    if (!ALLOWED_SERVICE_BINDINGS.includes(entry.binding)) problems.push(`runner preview service binding "${entry.binding}" is not on the allowlist`);
    if ("environment" in entry) problems.push("runner preview service binding must not name an environment");
    if (entry.binding === "GATEWAY") {
      if (entry.service !== gatewayName(prText) || entry.entrypoint !== "BotRunnerGate") {
        problems.push("runner preview GATEWAY must bind this pull request's own gateway");
      }
    }
    if (entry.binding === "GITHUB_STANDIN") {
      if (entry.service !== standinName(prText)) problems.push("runner preview GITHUB_STANDIN must bind this pull request's own stand-in");
    }
  }
  const serviceNames = services.map((entry) => entry?.binding);
  if (!serviceNames.includes("GATEWAY")) problems.push("runner preview must bind GATEWAY to this pull request's gateway");
  if (serviceNames.filter((name) => name === "GATEWAY").length !== 1) problems.push("runner preview must bind GATEWAY once");
  if (services.length !== new Set(serviceNames).size) problems.push("runner preview service bindings must be unique");
  if (!labelled) {
    if (serviceNames.includes("GITHUB_STANDIN")) problems.push("runner preview must not bind GITHUB_STANDIN without the preview-runner label");
  } else if (!serviceNames.includes("GITHUB_STANDIN")) {
    problems.push("labelled runner preview must bind GITHUB_STANDIN");
  }
  for (const entry of services) {
    if (typeof entry?.service === "string" && PRODUCTION_NAME.test(entry.service)) {
      problems.push("runner preview binds a production Worker");
    }
  }

  const vars = config.vars && typeof config.vars === "object" && !Array.isArray(config.vars) ? config.vars : {};
  if (!config.vars || typeof config.vars !== "object" || Array.isArray(config.vars)) problems.push("runner preview vars must be an object");
  for (const name of BACKGROUND_VARS) {
    if (vars[name] !== "0") problems.push(`background bot feature ${name} must be off in preview`);
  }
  for (const [name, value] of Object.entries(vars)) {
    if (typeof value !== "string") problems.push(`runner preview var "${name}" must be a string`);
    if (FORBIDDEN_VAR.test(name)) problems.push(`runner preview var "${name}" looks like a credential and is refused`);
  }
  if (vars.QA_DRIVER !== undefined) {
    if (!labelled) problems.push("runner preview must not set QA_DRIVER without the preview-runner label");
    else if (vars.QA_DRIVER !== "1") problems.push("labelled runner preview must set QA_DRIVER=1");
  }
  if (labelled && vars.QA_DRIVER !== "1") problems.push("labelled runner preview must set QA_DRIVER=1");
  if (Object.keys(vars).some((name) => name === "GITHUB_STANDIN" || /^QA_DRIVER_SECRET$/.test(name))) {
    // QA_DRIVER_SECRET is a Worker secret set separately, never a var. GITHUB_STANDIN is a binding, never a var.
    problems.push("runner preview binds secrets by name only; GITHUB_STANDIN and QA_DRIVER_SECRET are never vars");
  }
  if (vars.GITHUB_CALL_RESERVE !== undefined && !["on", "log", "off"].includes(vars.GITHUB_CALL_RESERVE)) {
    problems.push("GITHUB_CALL_RESERVE in preview must be on, log or off");
  }
  if (vars.GITHUB_READ_CACHE !== undefined && !["0", "1"].includes(vars.GITHUB_READ_CACHE)) {
    problems.push("GITHUB_READ_CACHE in preview must be 0 or 1");
  }
  return [...new Set(problems)];
}

/**
 * Render the runner's generated preview wrangler config from main's template. `template` is the parsed
 * wrangler.jsonc. Fails if `env.preview` is missing: the top level is production and must never be a fallback.
 * The output keeps an `env.preview` section so `wrangler deploy --env preview` reads only the validated preview.
 */
export function renderPreviewRunnerConfig(template, { pr, labelled }) {
  const prText = validPr(pr);
  const preview = template?.env?.preview;
  if (preview === undefined || preview === null || typeof preview !== "object" || Array.isArray(preview)) {
    throw new Error("infra/bot-runner/wrangler.jsonc has no env.preview section; refusing to fall back to production");
  }
  const cloned = JSON.parse(JSON.stringify(preview));
  const text = JSON.stringify(cloned).split("__PREVIEW__").join(prText);
  const config = JSON.parse(text);
  config.name = runnerName(prText);
  config.main = "src/index.js";
  config.workers_dev = false;
  config.compatibility_date = template.compatibility_date;
  config.compatibility_flags = template.compatibility_flags;
  config.migrations = template.migrations;
  config.observability = { enabled: true };
  // The template carries only GATEWAY; the labelled extras are generated, never checked in.
  config.services = Array.isArray(config.services) ? config.services : [];
  config.services = config.services.filter((entry) => entry?.binding !== "GITHUB_STANDIN");
  if (labelled) {
    config.services.push({ binding: "GITHUB_STANDIN", service: standinName(prText) });
  }
  config.vars = { ...(config.vars ?? {}) };
  delete config.vars.QA_DRIVER;
  if (labelled) config.vars.QA_DRIVER = "1";
  const problems = previewRunnerConfigProblems(config, { pr: prText, labelled });
  if (problems.length > 0) throw new Error(`generated runner preview config refused: ${problems.join("; ")}`);
  const root = {
    name: runnerName(prText),
    main: "src/index.js",
    compatibility_date: template.compatibility_date,
    compatibility_flags: template.compatibility_flags,
    workers_dev: false,
    env: { preview: config },
  };
  return JSON.stringify(root, null, 2) + "\n";
}

/** The stand-in Worker's generated config: private, one module, no bindings, no vars, no token. */
export function renderStandinConfig(template, pr) {
  const prText = validPr(pr);
  if (!template || typeof template !== "object" || Array.isArray(template)) throw new Error("stand-in template is not an object");
  if (template.workers_dev !== false) throw new Error("stand-in template must disable workers_dev");
  if (template.routes !== undefined || template.route !== undefined) throw new Error("stand-in template must have no routes");
  if (template.services !== undefined || template.durable_objects !== undefined || template.containers !== undefined) throw new Error("stand-in template must have no bindings or containers");
  if (template.vars !== undefined) throw new Error("stand-in template must have no vars");
  const preview = {
    name: standinName(prText),
    main: template.main ?? "index.mjs",
    compatibility_date: template.compatibility_date,
    workers_dev: false,
    observability: { enabled: true },
  };
  const root = {
    name: standinName(prText),
    main: preview.main,
    compatibility_date: template.compatibility_date,
    workers_dev: false,
    env: { preview },
  };
  return JSON.stringify(root, null, 2) + "\n";
}

/** Problems in one generated stand-in preview config. Empty when it is private with no bindings or vars. */
export function standinConfigProblems(config, { pr }) {
  const prText = validPr(pr);
  const problems = [];
  const section = config?.env?.preview;
  if (section === undefined || section === null || typeof section !== "object" || Array.isArray(section)) return ["stand-in config has no env.preview section"];
  if (section.name !== standinName(prText)) problems.push(`stand-in config name must be "${standinName(prText)}"`);
  if (section.workers_dev !== false) problems.push("stand-in preview must disable workers_dev");
  if (section.services !== undefined || section.durable_objects !== undefined || section.containers !== undefined) problems.push("stand-in preview must have no bindings or containers");
  if (section.vars !== undefined && Object.keys(section.vars).length > 0) problems.push("stand-in preview must have no vars");
  if (section.routes !== undefined || section.route !== undefined) problems.push("stand-in preview must have no routes");
  if (section.triggers !== undefined) problems.push("stand-in preview must have no triggers");
  if (config.containers !== undefined) problems.push("stand-in root must have no containers");
  return problems;
}

/**
 * The emulators Worker's generated preview config, with the preview-only binding to the runner added ONLY when the
 * pull request carries `preview-runner` (brief section 4b). Any checked-in runner binding is refused.
 */
export function renderEmulatorsPreviewConfig(templateRoot, { pr, labelled }) {
  const prText = validPr(pr);
  const preview = templateRoot?.env?.preview;
  if (preview === undefined || preview === null || typeof preview !== "object" || Array.isArray(preview)) {
    throw new Error("packages/emulators/wrangler.jsonc has no env.preview section");
  }
  const config = { ...JSON.parse(JSON.stringify(templateRoot)), env: { preview: JSON.parse(JSON.stringify(preview)) } };
  const declares = (services) => Array.isArray(services) && services.some((entry) => entry?.binding === "PREVIEW_RUNNER" || /^context-runner-pr\d+$/.test(String(entry?.service ?? "")));
  if (declares(templateRoot.services) || declares(preview.services)) {
    throw new Error("checked-in emulators config must not declare a preview runner binding");
  }
  delete config.env.preview.services;
  if (labelled) {
    config.env.preview.services = [{ binding: "PREVIEW_RUNNER", service: runnerName(prText) }];
  }
  return JSON.stringify(config, null, 2) + "\n";
}

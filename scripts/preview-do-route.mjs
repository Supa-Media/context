import { texRef, wantsTex } from "./tex-preview-ref.mjs";
import { pathToFileURL } from "node:url";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { classifyDurableObjectChanges } from "./preview-do-scope.mjs";
import { resolvePreviewRoute } from "../packages/sandbox/src/routing.mjs";
import { poolConfig, provisionLocal, emulatorPoolConfig, sharedObjectsConfig } from "../packages/sandbox/src/pool/config.mjs";
import { OBJECTS_MARKER, OBJECTS_VERSIONS, bundleExports } from "../packages/sandbox/src/pool/objects.mjs";
import { POOL_BINDINGS } from "../packages/sandbox/src/pool/registry.mjs";
import { parseJsonc } from "../packages/sandbox/src/config.mjs";

export const HOST = "context-preview-pool";
const REPO = "Supa-Media/context";

export function previewNamespacePlan({ pull, head, repository, classification }) {
  return resolvePreviewRoute({ pull, headSha: head, repository, classification });
}

// Read only the fixed Worker's control-plane settings. No URL, binding or
// attestation from the build or its PR description participates in selection.
export function poolRevision(host) {
  const bindings = host?.bindings;
  if (!Array.isArray(bindings) || bindings.length !== POOL_BINDINGS.length + 2) return null;
  const revision = bindings.find(b => b.type === "plain_text" && b.name === "POOL_REVISION")?.text;
  if (!/^[a-f0-9]{40}$/.test(revision ?? "")) return null;
  for (const name of ["REGISTRY", ...POOL_BINDINGS]) {
    if (!bindings.some(b => b.name === name && b.type === "durable_object_namespace" &&
        (!b.script_name || b.script_name === HOST) && !b.environment)) return null;
  }
  return revision;
}

export function routeDeployment({ pull, head, repository, host, existing, trustedRevision, classify = classifyDurableObjectChanges }) {
  const gate = previewNamespacePlan({ pull, head, repository });
  if (gate.mode === "skip" || repository !== REPO) return { mode: "skip", reason: "Stale or foreign build" };
  const previouslyShared = existing?.bindings?.some(b => b.name === "PREVIEW_POOL" && b.type === "service" && b.service === HOST);
  const converted = existing?.bindings?.some(b => b.type === "plain_text" && b.name === "POOL_CONVERTED" && b.text === "v1");
  // Never strand data that a gateway already keeps in its own namespaces.
  if (existing !== null && !previouslyShared) return { ...gate, provision: Boolean(converted) };
  // A separate Tex branch may still bind CreditRest directly on the gateway.
  // Retain the dedicated class unless we can use the trusted Tex main wrapper.
  if (texRef(pull.body) !== "main") {
    return { ...gate, provision: Boolean(previouslyShared), reason: "Custom Tex preview requires dedicated gateway storage" };
  }
  const deployedSha = poolRevision(host);
  if (!deployedSha || trustedRevision !== deployedSha) return { ...gate, provision: Boolean(previouslyShared) };
  const classification = classify({ deployedSha, head });
  const route = resolvePreviewRoute({
    pull, headSha: head, repository, classification,
    sharedAttestation: {
      target: "disposable-preview-pool", repository, pullRequest: pull.number, headSha: head, isolationVerified: true,
    },
  });
  return { ...route, provision: Boolean(previouslyShared && route.mode === "isolated") };
}

// New previews never inherit staging keys, even when the host is unavailable.
// Refuse a legacy preview before changing its encryption key or uploading a new build.
export function useScopedAuth({ existing }) {
  if (!existing) return true;
  const markers = existing.bindings.filter(b => b.name === "POOL_AUTH");
  if (!markers.length) throw new Error("Legacy preview requires migration before deploy. Existing encrypted data has been left intact.");
  if (markers.length !== 1 || markers[0].type !== "plain_text" || markers[0].text !== "v1") {
    throw new Error("Invalid preview authentication marker");
  }
  return true;
}

/** The layout a deployed gateway keeps its objects in: `v1`, `v2`, or null for a namespace per class. */
export function deployedObjects(existing) {
  const markers = existing?.bindings?.filter(b => b.name === OBJECTS_MARKER) ?? [];
  if (!markers.length) return null;
  if (markers.length !== 1 || markers[0].type !== "plain_text" || !Object.hasOwn(OBJECTS_VERSIONS, markers[0].text ?? "")) {
    throw new Error("Invalid preview shared-object marker");
  }
  return markers[0].text;
}

/**
 * Which layout this preview's gateway keeps its own classes in (`packages/sandbox/src/pool/objects.mjs`): `v2`, all of
 * them in one class and so one namespace of its own Worker; `v1`, four of them; or null, a namespace each. Nothing is
 * shared with another preview in any of them, so no classification gates it: the branch's own code runs inside it.
 *
 * - A gateway already deployed stays in its layout: no migration moves an object between namespaces.
 * - A fresh preview takes the newest layout its build exports the class of (a branch cut before a class existed does
 *   not), unless the switch (`vars.PREVIEW_SHARED_OBJECTS`) is "off".
 */
export function sharedObjectsPlan({ existing, bundle, off = false }) {
  const exports = bundleExports(bundle);
  const version = deployedObjects(existing);
  if (version !== null) {
    if (!exports.has(OBJECTS_VERSIONS[version].className)) {
      throw new Error("This preview keeps its objects in one shared class that this build does not export. " +
        "Merge main into the branch and push again. Its objects have been left intact.");
    }
    return version;
  }
  if (existing !== null || off) return null;
  return ["v2", "v1"].find((candidate) => exports.has(OBJECTS_VERSIONS[candidate].className)) ?? null;
}

/**
 * Whether the gateway must go up for Tex's sake: the pull request asks for Tex and the gateway that is up was
 * deployed without its bindings to it, so a push that changes no gateway code would leave the two unconnected.
 */
export function gatewayNeedsTex({ body, existing }) {
  return wantsTex(body) && existing !== null && !existing.bindings.some(b => b.name === "TEXTING");
}

/**
 * The rendered router config without its service bindings to the preview's Tex Worker. Cloudflare refuses a binding to
 * a Worker that does not exist (code 10143), and a preview that did not ask for Tex has none; the router answers its
 * Tex pages as unavailable without them. Throws when there is no such binding, so a rename cannot pass unnoticed.
 */
export function routerWithoutTex(text, pr) {
  const config = parseJsonc(text);
  const services = config?.env?.preview?.services ?? [];
  const kept = services.filter(s => s.service !== "context-agent-pr" + pr);
  if (kept.length === services.length) throw new Error("Expected the router's preview to bind its Tex Worker");
  config.env.preview.services = kept;
  return JSON.stringify(config, null, 2) + "\n";
}

export async function settings(name, env) {
  const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + env.CLOUDFLARE_ACCOUNT_ID +
    "/workers/scripts/" + name + "/settings", {
    headers: { Authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN }, redirect: "error", signal: AbortSignal.timeout(20000),
  });
  if (response.status === 404) {
    const body = await response.json();
    if (body?.success === false && body.errors?.length === 1 && body.errors[0].code === 10007) return null;
    throw new Error("Cloudflare did not confirm the Worker is absent");
  }
  if (!response.ok) throw new Error("Cannot determine preview binding state, HTTP " + response.status);
  const result = await response.json();
  if (!result.success || !Array.isArray(result.result?.bindings)) throw new Error("Incomplete preview binding state");
  return result.result;
}

/**
 * What this preview has and where its gateway's objects go. The deploy and the question of whether a run must wait
 * for its turn (scripts/preview-room.mjs) both read it here, so they cannot answer differently.
 */
export async function readRoute({ pull, head, repository, pr, env, read = settings, classify }) {
  const existing = await read("context-mcp-pr" + pr, env);
  const emulator = await read("context-emulators-pr" + pr, env);
  // A partial older deployment may already own an emulator namespace.
  const dedicatedEmulator = emulator && !emulator.bindings.some(b =>
    b.type === "service" && b.name === "PREVIEW_EMULATOR" && b.service === HOST);
  const host = dedicatedEmulator ? null : await read(HOST, env).catch(() => null);
  const revision = poolRevision(host);
  let trustedRevision;
  if (revision) {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", revision, "HEAD"], { stdio: "ignore" });
      trustedRevision = revision;
    } catch { /* A deployment outside trusted history cannot supply the pool. */ }
  }
  return { existing, route: routeDeployment({ pull, head, repository, existing, host, trustedRevision, classify }) };
}

/** Whether GitHub's answer is this repository's own pull request `pr`, closed or merged. */
export function closedPull({ pull, repository, pr }) {
  return repository === REPO && Number.isInteger(pull?.number) && String(pull.number) === pr && pull.state === "closed" &&
    pull.head?.repo?.full_name === repository && pull.base?.repo?.full_name === repository;
}

async function main(env) {
  const pull = JSON.parse(readFileSync(0, "utf8"));
  const { HEAD_SHA: head, GITHUB_REPOSITORY: repository, PR: pr } = env;
  // The pull request closed before this run got here (SUPA-433): nothing is planned, the deploy steps after this skip,
  // and the last step deletes its preview. Only this repository's own pull request, plainly closed, ends green.
  // One that moved to a newer commit still fails below: a green run is a base for the next deploy's plan
  // (scripts/deploy-plan.mjs), so a run that deployed nothing must not leave an open pull request's preview behind it.
  if (closedPull({ pull, repository, pr })) {
    appendFileSync(env.GITHUB_ENV, "PREVIEW_PR_CLOSED=true\n");
    console.log("Pull request #" + pr + " closed before its preview deployed: nothing is deployed, and the last step deletes the preview.");
    return;
  }
  if (repository !== REPO || String(pull.number) !== pr ||
      previewNamespacePlan({ pull, head, repository }).mode === "skip") throw new Error("Preview head changed");
  // With no `Tex ref:` line the preview is Context alone: nothing is started in Supa-Media/tex or waited for.
  appendFileSync(env.GITHUB_ENV, "PREVIEW_TEX=" + (wantsTex(pull.body) ? "yes" : "no") + "\n");
  appendFileSync(env.GITHUB_ENV, "PLANNED_TEX_REF=" + texRef(pull.body) + "\n");
  const { existing, route: planned } = await readRoute({ pull, head, repository, pr, env });
  let bundle = "";
  try { bundle = readFileSync("apps/mcp/.preview-build/index.js", "utf8"); } catch { /* No staged gateway: a namespace each. */ }
  const objects = sharedObjectsPlan({ existing, bundle, off: env.SHARED_OBJECTS_SWITCH === "off" });
  // `v2` leaves the shared host nothing of the gateway's to hold, so a new preview does not use it.
  const route = objects === "v2" ? { mode: "isolated", provision: false, reason: "Every class is in the preview's own one" } : planned;
  // A preview that got Tex from an earlier deploy keeps its Tex Worker, so its bindings still resolve.
  if (!wantsTex(pull.body) && await settings("context-agent-pr" + pr, env) === null) {
    const router = "infra/router/wrangler.preview.jsonc";
    writeFileSync(router, routerWithoutTex(readFileSync(router, "utf8"), pr));
  }
  const scoped = useScopedAuth({ existing });
  const file = "apps/mcp/wrangler.preview.toml";
  if (route.mode === "shared") {
    const emulator = "packages/emulators/wrangler.preview.jsonc";
    const gatewayConfig = poolConfig(readFileSync(file, "utf8"), pr, env.WORKERS_DEV_SUBDOMAIN);
    const emulatorConfig = emulatorPoolConfig(readFileSync(emulator, "utf8"), pr, env.WORKERS_DEV_SUBDOMAIN);
    writeFileSync(file, gatewayConfig);
    writeFileSync(emulator, emulatorConfig);
  }
  if (route.provision) writeFileSync(file, provisionLocal(readFileSync(file, "utf8"), pr));
  if (scoped && route.mode === "isolated" && !route.provision) {
    const config = readFileSync(file, "utf8");
    const marker = "[env.preview.vars]\n";
    if (config.split(marker).length !== 2) throw new Error("Missing preview variables section");
    writeFileSync(file, config.replace(marker, marker + 'POOL_AUTH = "v1"\n'));
  }
  // Last, on whatever the pool left: the preview's own classes become one class of its own Worker.
  if (objects) writeFileSync(file, sharedObjectsConfig(readFileSync(file, "utf8"), pr, objects));
  appendFileSync(env.GITHUB_ENV, "PREVIEW_SHARED_OBJECTS=" + (objects ?? "no") + "\n");
  appendFileSync(env.GITHUB_ENV, "PREVIEW_GATEWAY_POOL=" + (route.mode === "shared" ? "yes" : "no") + "\n");
  appendFileSync(env.GITHUB_ENV, "PREVIEW_SCOPED_AUTH=yes\n");
  // A transition must upload the new bindings even for an otherwise UI-only build.
  const converting = route.provision && existing.bindings.some(b => b.name === "PREVIEW_POOL");
  appendFileSync(env.GITHUB_ENV, "PREVIEW_FORCE_GATEWAY=" + (converting || !existing || gatewayNeedsTex({ body: pull.body, existing }) ? "yes" : "no") + "\n");
  console.log("Gateway namespace mode: " + route.mode + ". " + route.reason);
  console.log("Gateway's own object classes: " + (objects ? "one class (" + OBJECTS_VERSIONS[objects].className + ")." : "one namespace each."));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.env);

/**
 * Import hooks for the runner's own files, so they load unchanged: Cloudflare's module is the tests' stub, and the
 * box's supervisor and reply slot start simulated processes, sleep on the simulated clock and see no process of this
 * machine's.
 */
const RUNNER = "/infra/bot-runner/src/";
const stub = (name) => ({ url: new URL(`./stubs/${name}`, import.meta.url).href, shortCircuit: true });

export async function resolve(specifier, context, next) {
  if (specifier === "cloudflare:workers") return { url: new URL("../test/stubs/cloudflare-workers.mjs", import.meta.url).href, shortCircuit: true };
  if (specifier === "cloudflare:workflows") return stub("cloudflareWorkflows.mjs");
  if (context.parentURL?.includes(RUNNER)) {
    if (specifier === "node:child_process") return stub("childProcess.mjs");
    if (specifier === "node:timers/promises") return stub("timersPromises.mjs");
    if (specifier === "node:fs") return stub("fs.mjs");
    // The image installs work.mjs under this name (Dockerfile).
    if (specifier === "./context-work.mjs") return next("./work.mjs", context);
  }
  return next(specifier, context);
}

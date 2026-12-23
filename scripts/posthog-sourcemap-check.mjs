/**
 * Can our existing PostHog key upload web source maps, and does PostHog use
 * them? The gate that opens slice 1 of moving web errors from Sentry to
 * PostHog (SUPA-256): source maps are a completion gate, so before any app
 * code changes, this proves the path end to end with a made-up bundle.
 *
 * 1. Bundles a small made-up script, minified, with its source map.
 * 2. `posthog-cli sourcemap inject` stamps a chunk id into it, and
 *    `posthog-cli sourcemap upload` sends the map with the personal API key.
 * 3. Runs the bundle, catches the error it throws, and sends one `$exception`
 *    event shaped the way posthog-js sends one, with the chunk id on its frame.
 * 4. Reads the event back (HogQL) until PostHog has resolved the frame, and
 *    checks it points at the made-up source file and line.
 *
 * Nothing of anyone's is sent: the source, the error text and the distinct id
 * are fixed made-up values. **This job's log is public**, so no key, host
 * answer body or event payload is printed, only statuses and pass/fail.
 *
 * Needs POSTHOG_PERSONAL_API_KEY and POSTHOG_PROJECT_ID (the upload and the
 * read) and EXPO_PUBLIC_POSTHOG_KEY (the public project token the event is
 * sent with). EXPO_PUBLIC_POSTHOG_HOST is optional (US cloud by default).
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

export const SYNTHETIC_FILE = "synthetic-sourcemap-check.js";
export const SYNTHETIC_MESSAGE = "Synthetic source map check";
/** The line `throw` sits on in SYNTHETIC_SOURCE, 1-based. */
export const SYNTHETIC_THROW_LINE = 7;
export const SYNTHETIC_SOURCE = [
  "// Made-up code for the PostHog source map check. Nothing real.",
  "function innerStep(count) {",
  "  if (count > 2) {",
  "    return count * 2;",
  "  }",
  "  const reason = \"check\";",
  "  throw new Error(\"Synthetic source map check\" + (reason ? \"\" : \"!\"));",
  "}",
  "export function runSyntheticCheck() {",
  "  return innerStep(1);",
  "}",
  "",
].join("\n");

/** `https://us.i.posthog.com` ingests; `https://us.posthog.com` answers the API. */
export function apiHost(ingestHost) {
  const match = /^https:\/\/(us|eu)\.i\.posthog\.com\/?$/.exec(ingestHost);
  return match ? `https://${match[1]}.posthog.com` : ingestHost.replace(/\/$/, "");
}

/** The chunk id `posthog-cli sourcemap inject` writes as a trailing comment. */
export function chunkIdOf(bundle) {
  const match = /\/\/# chunkId=([0-9a-zA-Z-]+)\s*$/m.exec(bundle);
  return match ? match[1] : null;
}

/** The first stack frame in the bundle, as file, line and column. */
export function bundleFrame(stack, bundleName) {
  for (const line of String(stack).split("\n")) {
    const match = /at (?:(\S+) \()?(.+):(\d+):(\d+)\)?$/.exec(line.trim());
    if (match && match[2].endsWith(bundleName)) {
      return { function: match[1] ?? "?", lineno: Number(match[3]), colno: Number(match[4]) };
    }
  }
  return null;
}

/** One `$exception` event in the shape posthog-js sends. */
export function exceptionEvent({ token, checkId, frame, chunkId, filename }) {
  return {
    api_key: token,
    event: "$exception",
    distinct_id: "sourcemap-check",
    properties: {
      $exception_list: [{
        type: "Error",
        value: SYNTHETIC_MESSAGE,
        mechanism: { handled: true, synthetic: false, type: "generic" },
        stacktrace: {
          type: "raw",
          frames: [{
            platform: "web:javascript",
            filename,
            function: frame.function,
            lineno: frame.lineno,
            colno: frame.colno,
            in_app: true,
            chunk_id: chunkId,
          }],
        },
      }],
      app_env: "ci-check",
      sourcemap_check_id: checkId,
      $process_person_profile: false,
    },
  };
}

/**
 * Did PostHog resolve the frame to the made-up source? Answers the reason it
 * did not, so a failing run says which half broke.
 */
export function resolvedVerdict(exceptionList) {
  const list = typeof exceptionList === "string" ? JSON.parse(exceptionList) : exceptionList;
  const frames = list?.[0]?.stacktrace?.frames;
  if (!Array.isArray(frames) || frames.length === 0) return { ok: false, why: "no frames on the stored event" };
  const frame = frames.find((item) => item?.resolved === true) ?? frames[0];
  if (frame?.resolved !== true) {
    return { ok: false, why: `frame not resolved (${String(frame?.resolve_failure ?? "no reason given").slice(0, 120)})` };
  }
  const source = String(frame.source ?? frame.filename ?? "");
  if (!source.endsWith(SYNTHETIC_FILE)) return { ok: false, why: "frame resolved to another file" };
  if (Number(frame.line ?? frame.lineno) !== SYNTHETIC_THROW_LINE) {
    return { ok: false, why: `frame resolved to line ${frame.line ?? frame.lineno}, expected ${SYNTHETIC_THROW_LINE}` };
  }
  return { ok: true, why: `resolved to ${SYNTHETIC_FILE}:${SYNTHETIC_THROW_LINE}` };
}

/**
 * The lines of the CLI's error output that say why an upload was refused,
 * without colour codes or the request URL (it holds the project id).
 */
export function refusalLines(stderr) {
  return stderr
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split("\n")
    .filter((line) => /status='\d+'|scope|permission|forbidden/i.test(line))
    .map((line) => line.replace(/url='[^']*'\s*/g, "").replace(/^.*?(API error)/, "$1").trim())
    .filter((line, index, all) => all.indexOf(line) === index)
    .slice(0, 2)
    .join(" | ")
    .slice(0, 400);
}

function need(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Run one fixed HogQL query (counts only); answers the rows, or the HTTP status when refused. */
async function hogql(api, projectId, personalKey, query) {
  const answer = await fetch(`${api}/api/projects/${encodeURIComponent(projectId)}/query/`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${personalKey}` },
    body: JSON.stringify({ query: { kind: "HogQLQuery", query } }),
  });
  if (!answer.ok) return { status: answer.status, rows: [] };
  return { status: answer.status, rows: (await answer.json())?.results ?? [] };
}

/**
 * Does the public token the event is sent with belong to the project the key
 * reads from? A mismatch stores the event in one project and reads another,
 * which looks exactly like "event not stored yet". Answers true, false, or
 * null when the project could not be read. Never prints either token.
 */
export async function tokenMatchesProject(api, projectId, personalKey, token) {
  const answer = await fetch(`${api}/api/projects/${encodeURIComponent(projectId)}/`, {
    headers: { authorization: `Bearer ${personalKey}` },
  });
  if (!answer.ok) return null;
  const body = await answer.json();
  return typeof body?.api_token === "string" ? body.api_token === token : null;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const personalKey = need("POSTHOG_PERSONAL_API_KEY");
  const projectId = need("POSTHOG_PROJECT_ID");
  const token = need("EXPO_PUBLIC_POSTHOG_KEY");
  const ingest = (process.env.EXPO_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com").replace(/\/$/, "");
  const api = apiHost(ingest);
  const checkId = `check-${Date.now().toString(36)}`;

  const work = mkdtempSync(join(tmpdir(), "ph-sourcemap-"));
  const dist = join(work, "dist");
  mkdirSync(dist);
  writeFileSync(join(work, SYNTHETIC_FILE), SYNTHETIC_SOURCE);
  const bundleName = `${checkId}.mjs`;
  // The workflow installs esbuild, pinned, outside the repository (CHECK_TOOLS).
  const { build } = process.env.CHECK_TOOLS
    ? createRequire(join(process.env.CHECK_TOOLS, "tools.cjs"))("esbuild")
    : await import("esbuild");
  await build({
    entryPoints: [join(work, SYNTHETIC_FILE)],
    outfile: join(dist, bundleName),
    bundle: true,
    minify: true,
    format: "esm",
    sourcemap: true,
    sourcesContent: true,
    logLevel: "error",
  });

  const cli = process.env.POSTHOG_CLI ?? "posthog-cli";
  const cliEnv = { ...process.env, POSTHOG_CLI_API_KEY: personalKey, POSTHOG_CLI_PROJECT_ID: projectId, POSTHOG_CLI_TOKEN: personalKey, POSTHOG_CLI_ENV_ID: projectId };
  // Both steps call PostHog's API (inject looks the release up). Their output
  // is captured, never inherited: it carries request URLs with the project id.
  const release = ["--release-name", "context-sourcemap-check", "--release-version", checkId];
  for (const step of ["inject", "upload"]) {
    try {
      execFileSync(cli, ["--host", api, "sourcemap", step, "--directory", dist, ...release], { env: cliEnv, stdio: ["ignore", "ignore", "pipe"] });
    } catch (error) {
      // The CLI's own message names the refusal (a missing scope); keys never appear in it.
      const said = refusalLines(String(error.stderr ?? ""));
      console.log(`${step}: FAILED${said ? ` (${said})` : ""}`);
      console.log("RESULT: the existing key cannot upload source maps; a key with error tracking write is needed.");
      process.exit(2);
    }
    console.log(`${step}: ok`);
  }

  const bundle = readFileSync(join(dist, bundleName), "utf8");
  const chunkId = chunkIdOf(bundle);
  if (!chunkId) throw new Error("inject left no chunk id in the bundle");
  let thrown;
  try {
    const mod = await import(pathToFileURL(join(dist, bundleName)).href);
    mod.runSyntheticCheck();
  } catch (error) {
    thrown = error;
  }
  const frame = bundleFrame(thrown?.stack, bundleName);
  if (!frame) throw new Error("the made-up bundle did not throw from its own file");
  const filename = `https://sourcemap-check.invalid/${bundleName}`;

  const sent = await fetch(`${ingest}/i/v0/e/`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(exceptionEvent({ token, checkId, frame, chunkId, filename })),
  });
  console.log(`event: HTTP ${sent.status}`);
  if (!sent.ok) process.exit(1);

  const match = await tokenMatchesProject(api, projectId, personalKey, token);
  console.log(`public token belongs to the project the key reads from: ${match === null ? "could not be read" : match ? "yes" : "NO"}`);

  const query = `select properties.$exception_list from events where event = '$exception' and properties.sourcemap_check_id = '${checkId}' and timestamp > now() - interval 1 hour limit 1`;
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    await sleep(10_000);
    const answer = await fetch(`${api}/api/projects/${encodeURIComponent(projectId)}/query/`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${personalKey}` },
      body: JSON.stringify({ query: { kind: "HogQLQuery", query } }),
    });
    if (!answer.ok) {
      console.log(`read: HTTP ${answer.status}`);
      if (answer.status === 401 || answer.status === 403) process.exit(3);
      continue;
    }
    const rows = (await answer.json())?.results ?? [];
    if (rows.length === 0) {
      console.log(`read ${attempt}: event not stored yet`);
      if (attempt % 5 === 0) {
        // Counts only: separates "nothing arrives in this project" from "ours is missing".
        const recent = await hogql(api, projectId, personalKey, "select count(), countIf(event = '$exception') from events where timestamp > now() - interval 15 minute");
        const tagged = await hogql(api, projectId, personalKey, `select count() from events where properties.sourcemap_check_id = '${checkId}'`);
        console.log(`diagnosis: events in this project, last 15 min: ${recent.rows[0]?.[0] ?? `HTTP ${recent.status}`} (exceptions ${recent.rows[0]?.[1] ?? "?"}); events tagged with this check, any time: ${tagged.rows[0]?.[0] ?? `HTTP ${tagged.status}`}`);
      }
      continue;
    }
    const verdict = resolvedVerdict(rows[0][0]);
    console.log(`read ${attempt}: ${verdict.ok ? "PASS" : "not yet"}: ${verdict.why}`);
    if (verdict.ok) {
      console.log(`RESULT: PASS. Source map uploaded with the existing key and the made-up error ${verdict.why} (check ${checkId}).`);
      return;
    }
  }
  console.log(`RESULT: FAILED. The event was not resolved within five minutes.${match === false ? " The public token does not belong to the project the key reads from: set EXPO_PUBLIC_POSTHOG_KEY and POSTHOG_PROJECT_ID from the same PostHog project." : ""}`);
  process.exit(4);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(new URL(import.meta.url).pathname)) {
  main().catch((error) => {
    console.log(`RESULT: FAILED (${String(error?.message ?? error).slice(0, 200)})`);
    process.exit(1);
  });
}

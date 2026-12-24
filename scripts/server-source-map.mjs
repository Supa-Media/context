#!/usr/bin/env node
/**
 * Let PostHog read a bundled Worker's error frames back as our own source (SUPA-256).
 *
 *   node scripts/server-source-map.mjs upload <built bundle> <release name>
 *   node scripts/server-source-map.mjs check <built bundle>
 *
 * `upload` runs in a job of its own (`upload-server-source-map.yml`), on what `wrangler deploy --dry-run --outdir` built,
 * before the deploy of the same commit. It uploads that bundle's source map with `posthog-cli`, then prints `setting=<value>`, the Worker's `ERROR_SOURCE_MAP`
 * (`packages/shared/src/stackFrames.cjs`): the file, the map's id, and which of its lines are ours. Nothing is printed
 * unless the upload worked, so a Worker never sends frames nothing can read.
 *
 * `check` runs in the deploy job, on the bundle it is about to ship. It works the setting out again from that bundle and
 * prints it only when it is the one `upload` answered (`UPLOADED`): the id is a digest, so a map of any other bundle, or
 * an answer something else wrote, is refused.
 *
 * The bundle that ships is not changed. The id is a digest of the bundle and its map, stamped on the uploaded copies
 * where the CLI's own `inject` step would write it. The uploaded map names files from the repository's root, never
 * this machine's folders, and a dependency's text is left out.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { apiHost } from "./posthog-sourcemap-check.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OURS = /^(?:apps|packages|infra)\/(?!.*(?:^|\/)node_modules\/)/;
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Cloudflare refuses a variable over 5 KB. */
const MAX_SETTING = 4_000;

/** For each generated line, the indexes of the sources its mappings name. */
export function sourcesByLine(mappings) {
  let source = 0;
  return mappings.split(";").map((line) => {
    const named = new Set();
    for (const segment of line.split(",")) {
      const fields = [];
      let value = 0;
      let shift = 0;
      for (const letter of segment) {
        const digit = DIGITS.indexOf(letter);
        if (digit < 0) throw new Error("unreadable source map");
        value += (digit & 31) * 2 ** shift;
        shift += 5;
        if (digit & 32) continue;
        fields.push(value % 2 ? -Math.floor(value / 2) : value / 2);
        value = 0;
        shift = 0;
      }
      if (fields.length < 4) continue;
      source += fields[1];
      named.add(source);
    }
    return named;
  });
}

/** Runs of lines that are only ours, 1-based. A line with no mapping joins a run it sits inside, and starts none. */
export function ourLines(lines, isOurs) {
  const runs = [];
  let open = null;
  lines.forEach((named, index) => {
    if (named.size === 0) return;
    if (![...named].every(isOurs)) open = null;
    else if (open) open[1] = index + 1;
    else runs.push(open = [index + 1, index + 1]);
  });
  return runs;
}

/** A source's path from the repository's root, or from `node_modules/` for a dependency. */
export function repoPath(source, mapDir, root = ROOT) {
  const path = relative(root, resolve(mapDir, source)).replaceAll("\\", "/");
  if (OURS.test(path)) return path;
  const at = path.lastIndexOf("node_modules/");
  return at < 0 ? "generated" : path.slice(at);
}

/** The copies to upload, and the setting that goes with them. */
export function prepare(bundlePath, root = ROOT) {
  const file = basename(bundlePath);
  const bundle = readFileSync(bundlePath, "utf8");
  const map = JSON.parse(readFileSync(`${bundlePath}.map`, "utf8"));
  const mapDir = resolve(dirname(bundlePath), map.sourceRoot ?? "");
  const sources = map.sources.map((source) => repoPath(source, mapDir, root));
  const clean = {
    version: 3,
    file,
    sources,
    sourcesContent: sources.map((source, index) => (OURS.test(source) ? map.sourcesContent?.[index] ?? null : null)),
    names: map.names,
    mappings: map.mappings,
  };
  const runs = ourLines(sourcesByLine(map.mappings), (index) => OURS.test(sources[index] ?? ""));
  if (!runs.length) throw new Error("the bundle holds no line of ours");
  const digest = createHash("sha256").update(bundle).update("\0").update(JSON.stringify(clean)).digest("hex");
  const id = [digest.slice(0, 8), digest.slice(8, 12), digest.slice(12, 16), digest.slice(16, 20), digest.slice(20, 32)].join("-");
  const setting = `${file}/${id}/${runs.map((run) => run.join("-")).join(",")}`;
  if (setting.length > MAX_SETTING) throw new Error("the line list is too long for a Worker variable");
  const code = bundle.replace(/\n?\/\/# sourceMappingURL=[^\n]*\s*$/, "");
  return {
    file,
    setting,
    bundle: `${code}\n//# chunkId=${id}\n//# sourceMappingURL=${file}.map\n`,
    map: JSON.stringify({ ...clean, chunk_id: id }),
  };
}

export function upload(bundlePath, { cli, host, name, release, env, run = execFileSync, root = ROOT }) {
  const made = prepare(bundlePath, root);
  const directory = mkdtempSync(join(tmpdir(), "server-map-"));
  try {
    writeFileSync(join(directory, made.file), made.bundle);
    writeFileSync(join(directory, `${made.file}.map`), made.map);
    // Its output carries request addresses, which name the project: captured, never printed.
    run(cli, ["--host", host, "sourcemap", "upload", "--directory", directory, "--release-name", name, "--release-version", release], {
      env, stdio: ["ignore", "ignore", "pipe"],
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  return made.setting;
}

/** The setting of the bundle about to ship, when it is the one whose map was uploaded. Else throws. */
export function check(bundlePath, uploaded, root = ROOT) {
  const { setting } = prepare(bundlePath, root);
  if (setting !== uploaded) throw new Error("the uploaded map is another bundle's");
  return setting;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, bundlePath, name] = process.argv.slice(2);
  try {
    if (command === "check") {
      console.log(`setting=${check(bundlePath, process.env.UPLOADED)}`);
    } else {
      const { POSTHOG_PERSONAL_API_KEY: key, POSTHOG_PROJECT_ID: project, GITHUB_SHA: release, POSTHOG_CLI: cli } = process.env;
      if (command !== "upload" || !bundlePath || !name || !key || !project || !release || !cli) throw new Error("missing configuration");
      const host = apiHost(process.env.EXPO_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com");
      const env = { ...process.env, POSTHOG_CLI_API_KEY: key, POSTHOG_CLI_PROJECT_ID: project, POSTHOG_CLI_TOKEN: key, POSTHOG_CLI_ENV_ID: project };
      console.log(`setting=${upload(bundlePath, { cli, host, name, release, env })}`);
    }
  } catch {
    // This log is public, and the CLI's own words can name the project.
    console.error(`::warning::Source map ${command === "check" ? "is not this bundle's" : "upload failed"}; this deploy's errors carry no frames.`);
    process.exitCode = 1;
  }
}

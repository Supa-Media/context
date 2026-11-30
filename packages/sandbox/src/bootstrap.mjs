#!/usr/bin/env node

/**
 * The configs a preview's first deploy puts its gateway and its Tex Worker up with.
 *
 * The two Workers bind each other, and Cloudflare refuses a binding to a Worker, or to a Durable Object class in one,
 * that does not exist yet. Tex's chat, job and Lab job objects are the Tex Worker's (Supa-Media/tex's wrangler.jsonc), and
 * the gateway binds them there by `script_name`. So on a preview whose Tex Worker does not exist yet:
 *
 *   1. the gateway goes up without its `TEXTING` service binding and without every Durable Object binding in the Tex
 *      Worker (`gateway`);
 *   2. the Tex Worker goes up without its binding to itself, `TEXTING` (`agent`), and its first deploy makes the
 *      classes;
 *   3. both go up again in full (.github/workflows/deploy-preview.yml).
 *
 * Each command reads the rendered config (`config.mjs render`) and writes the bootstrap copy beside it, so relative
 * paths still resolve. It fails when what it removes is not there exactly as expected, so a renamed binding cannot
 * quietly leave a first deploy refused.
 *
 *   node packages/sandbox/src/bootstrap.mjs gateway --pr <N>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PR_PATTERN, parseJsonc } from "./config.mjs";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));

export const BOOTSTRAP = {
  gateway: { rendered: "apps/mcp/wrangler.preview.toml", bootstrap: "apps/mcp/wrangler.preview.bootstrap.toml" },
};

function validPr(pr) {
  const text = String(pr);
  if (!PR_PATTERN.test(text)) throw new Error("--pr must be a positive whole number (no leading zero, at most seven digits)");
  return text;
}

/** The TOML text split into blocks: each starts at a table header and runs to the next one. */
function tomlBlocks(text) {
  const blocks = [];
  let current = [];
  for (const line of text.split("\n")) {
    if (/^\[/.test(line) && current.length > 0) {
      blocks.push(current);
      current = [];
    }
    current.push(line);
  }
  blocks.push(current);
  return blocks;
}

const valueOf = (block, key) => {
  for (const line of block) {
    const match = new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`).exec(line);
    if (match) return match[1];
  }
  return undefined;
};

/**
 * The rendered gateway config without its `TEXTING` service binding and without every Durable Object binding in the
 * preview's Tex Worker. Throws unless there is exactly one `TEXTING` binding and at least one such Durable Object.
 */
export function gatewayBootstrap(text, { pr }) {
  const agent = `context-agent-pr${validPr(pr)}`;
  let texting = 0;
  let objects = 0;
  const kept = tomlBlocks(text).filter((block) => {
    const header = block[0].trim();
    if (header === "[[env.preview.services]]" && valueOf(block, "binding") === "TEXTING") {
      texting += 1;
      return false;
    }
    if (header === "[[env.preview.durable_objects.bindings]]" && valueOf(block, "script_name") === agent) {
      objects += 1;
      return false;
    }
    return true;
  });
  if (texting !== 1) throw new Error(`expected one TEXTING binding in the gateway's preview, found ${texting}`);
  if (objects === 0) throw new Error("expected the gateway's preview to bind Durable Objects in its Tex Worker, found none");
  return kept.map((block) => block.join("\n")).join("\n");
}

function main(argv) {
  const [which, flag, pr] = argv;
  const target = BOOTSTRAP[which];
  if (target === undefined || flag !== "--pr" || pr === undefined) {
    process.stderr.write("usage: bootstrap.mjs gateway --pr <N>\n");
    return 2;
  }
  try {
    const text = readFileSync(`${REPO}${target.rendered}`, "utf8");
    const out = gatewayBootstrap(text, { pr });
    writeFileSync(`${REPO}${target.bootstrap}`, out);
    process.stdout.write(`wrote ${target.bootstrap}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}

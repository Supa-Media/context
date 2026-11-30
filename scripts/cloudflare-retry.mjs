#!/usr/bin/env node
/**
 * Run a Cloudflare command (wrangler), and run it again when Cloudflare's API failed on its own side.
 *
 *   node scripts/cloudflare-retry.mjs -- pnpm --dir infra/router exec wrangler deploy ...
 *   printf '%s' "$VALUE" | node scripts/cloudflare-retry.mjs --stdin -- pnpm ... wrangler secret put NAME ...
 *
 * A preview's router step failed on "Internal authentication error: internal server error [code: 10500]" and needed a
 * manual re-run (context#4935, 2026-11-30). Billy (2026-11-30): such errors retry automatically with backoff and say
 * so in the log. Only Cloudflare's own transient failures retry (`TRANSIENT`), up to three more times after 5, 15 and
 * 30 seconds; anything else fails at once, as before. Each retry prints a `::warning::` naming the attempt and the code.
 *
 * With `--stdin`, the command's stdin (a secret's value) is read once and handed to every attempt; it is never
 * printed. Its output is passed through as it comes, and kept only to look for the codes. The commands it runs are idempotent: a deploy or a
 * secret put that is run again sets the same thing.
 */
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Cloudflare's own side failed, or the connection to it did: worth the same request again. */
export const TRANSIENT = /\[code: (10500|10013|10002)\]|Internal (authentication|server) error|\b(502|503|504)\b[^\n]{0,40}(Bad Gateway|Service Unavailable|Gateway Time-?out)|ECONNRESET|ETIMEDOUT|fetch failed/i;

/** The waits before each retry, in milliseconds. */
export const BACKOFF_MS = [5_000, 15_000, 30_000];

/** What a failed attempt's output names, for the warning: the Cloudflare code, or the kind of failure. */
export function transientCause(output) {
  const match = TRANSIENT.exec(output);
  if (!match) return null;
  const code = /\[code: (10500|10013|10002)\]/.exec(output);
  return code ? `code ${code[1]}` : match[0].slice(0, 60);
}

function runOnce(command, args, input) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: [input === null ? "inherit" : "pipe", "pipe", "pipe"] });
    let seen = "";
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      seen = (seen + chunk).slice(-20_000);
    });
    child.stderr.on("data", (chunk) => {
      process.stderr.write(chunk);
      seen = (seen + chunk).slice(-20_000);
    });
    if (input !== null) child.stdin.end(input);
    child.on("error", (error) => resolve({ code: 127, seen: String(error) }));
    child.on("close", (code) => resolve({ code: code ?? 1, seen }));
  });
}

/** Run `command args` until it succeeds, fails for a reason of its own, or the waits run out. Resolves its exit code. */
export async function withRetries(command, args, { input = null, waits = BACKOFF_MS, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), run = runOnce, log = console.log } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    const { code, seen } = await run(command, args, input);
    if (code === 0) return 0;
    const cause = transientCause(seen);
    if (cause === null || attempt >= waits.length) return code;
    log(`::warning::Cloudflare failed on its own side (${cause}); retrying in ${waits[attempt] / 1000} s, attempt ${attempt + 2} of ${waits.length + 1}.`);
    await sleep(waits[attempt]);
  }
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf("--");
  const [command, ...args] = at >= 0 ? process.argv.slice(at + 1) : [];
  if (!command) {
    console.error("cloudflare-retry: node scripts/cloudflare-retry.mjs -- <command> [args...]");
    process.exit(2);
  }
  const piped = process.argv.slice(2, at).includes("--stdin");
  process.exit(await withRetries(command, args, { input: piped ? await readStdin() : null }));
}

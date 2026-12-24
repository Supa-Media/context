#!/usr/bin/env node
/**
 * Waits, before the gateway deploys, until every Durable Object class its bindings reach in another Worker
 * (`script_name`) is that Worker's: Tex's live objects, transferred to Tex's Worker with Cloudflare's
 * class transfer migration (docs/decisions/texting-assistant/tex-durable-objects.md).
 *
 * Why: the transfer is applied by the destination's deploy, and the two Workers deploy side by side. Until it lands,
 * the gateway's old version keeps working (Cloudflare forwards its binding to the transferred class), but a gateway
 * version bound to a class the other Worker does not hold yet is refused. So the gateway waits for the class.
 *
 *   node scripts/wait-durable-object-home.mjs <wrangler.toml> <env|production> [--timeout-ms N]
 *
 * A `.jsonc` file (the email Worker's) is read the same way. `--timeout-ms 0` checks once and fails at once with the
 * missing names: the email Worker's deploy uses it, as it must not deploy before the bound Worker holds the class.
 *
 * Reads CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. A config with no `script_name` binding exits at once. Prints
 * script and class names only.
 */

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The `{ className, scriptName }` of every Durable Object binding in `env` ("production" = top level) that names a script. */
export function boundElsewhere(toml, env) {
  const header = env === "production" ? "[[durable_objects.bindings]]" : `[[env.${env}.durable_objects.bindings]]`;
  const found = [];
  let block = null;
  for (const raw of toml.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      if (block !== null && block.scriptName) found.push(block);
      block = line === header ? { className: null, scriptName: null } : null;
      continue;
    }
    if (block === null) continue;
    const match = /^(class_name|script_name)\s*=\s*"([^"]+)"/.exec(line);
    if (match) block[match[1] === "class_name" ? "className" : "scriptName"] = match[2];
  }
  if (block !== null && block.scriptName) found.push(block);
  return found.filter((entry) => entry.className !== null);
}

/** JSONC text as plain JSON: comments and trailing commas removed, string contents left alone. */
export function stripJsonc(text) {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
    } else out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

/** The same as `boundElsewhere`, for a wrangler.jsonc (the email Worker's config). */
export function boundElsewhereJsonc(jsonc, env) {
  const config = JSON.parse(stripJsonc(jsonc));
  const scope = env === "production" ? config : config.env?.[env];
  const bindings = scope?.durable_objects?.bindings ?? [];
  return bindings
    .filter((binding) => binding.script_name && binding.class_name)
    .map((binding) => ({ className: binding.class_name, scriptName: binding.script_name }));
}

/** Which of `wanted` are missing from the account's namespaces (`[{ script, class }]`). */
export function missingFrom(namespaces, wanted) {
  const held = new Set(namespaces.map((namespace) => `${namespace.script}#${namespace.class}`));
  return wanted.filter((entry) => !held.has(`${entry.scriptName}#${entry.className}`));
}

export async function listNamespaces({ token, account, fetchImpl = fetch }) {
  const all = [];
  for (let page = 1; page <= 50; page += 1) {
    const response = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/durable_objects/namespaces?per_page=1000&page=${page}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.success !== true || !Array.isArray(body.result)) throw new Error(`namespace list answered ${response.status}`);
    all.push(...body.result);
    const pages = body.result_info?.total_pages;
    if (!Number.isFinite(pages) || page >= pages || body.result.length === 0) break;
  }
  return all;
}

async function main() {
  const [file, env, ...rest] = process.argv.slice(2);
  if (!file || !env) {
    console.error("usage: wait-durable-object-home.mjs <wrangler.toml> <env|production> [--timeout-ms N]");
    process.exit(2);
  }
  const timeoutAt = rest.indexOf("--timeout-ms");
  const timeoutMs = timeoutAt === -1 ? 15 * 60_000 : Number(rest[timeoutAt + 1]);
  const text = readFileSync(file, "utf8");
  const wanted = file.endsWith(".jsonc") ? boundElsewhereJsonc(text, env) : boundElsewhere(text, env);
  if (wanted.length === 0) {
    console.log("No Durable Object binding names another Worker; nothing to wait for.");
    return;
  }
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account) {
    console.error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required.");
    process.exit(2);
  }
  const until = Date.now() + timeoutMs;
  for (;;) {
    const missing = missingFrom(await listNamespaces({ token, account }), wanted);
    if (missing.length === 0) {
      console.log(`Every bound class is home: ${wanted.map((entry) => `${entry.scriptName}#${entry.className}`).join(", ")}.`);
      return;
    }
    if (Date.now() > until) {
      console.error(`Still not held by their Worker: ${missing.map((entry) => `${entry.scriptName}#${entry.className}`).join(", ")}. Deploy that Worker first.`);
      process.exit(1);
    }
    console.log(`Waiting for ${missing.map((entry) => `${entry.scriptName}#${entry.className}`).join(", ")}.`);
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(String(error?.message ?? error));
    process.exit(1);
  });
}

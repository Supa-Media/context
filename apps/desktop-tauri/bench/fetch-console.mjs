#!/usr/bin/env node
// Downloads the console's public web build into a folder, following every file
// name the document, stylesheets and scripts mention. No credentials are sent.
//   node fetch-console.mjs <out dir> [origin]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";
import { gzipSync } from "node:zlib";

const out = normalize(process.argv[2]);
const origin = process.argv[3] ?? "https://context.lc";
const NAMES = /\/(?:_expo\/static|assets)\/[\w@./%+-]+?\.(?:js|css|woff2|ttf|png|svg|wasm)\b|\/[\w-]+\.(?:woff2|css|ico|webmanifest)\b/g;
const seen = new Set();
let total = 0;
let packed = 0;

async function take(path, as = path) {
  if (seen.has(path)) return;
  seen.add(path);
  const response = await fetch(origin + path, { redirect: "manual" });
  const type = response.headers.get("content-type") ?? "";
  // The site answers an unknown path with its page, which is not a file.
  if (response.status !== 200 || (as !== "/index.html" && type.startsWith("text/html"))) return;
  const body = Buffer.from(await response.arrayBuffer());
  const file = normalize(join(out, as));
  if (!file.startsWith(out + sep)) throw new Error(`${as} is outside the folder`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
  total += body.length;
  packed += gzipSync(body).length;
  if (/\.(?:html|js|css)$/.test(as)) await Promise.all([...new Set(body.toString("utf8").match(NAMES) ?? [])].map((p) => take(p)));
}
await take("/console", "/index.html");
console.log(JSON.stringify({ files: seen.size, bytes: total, gzip: packed }));

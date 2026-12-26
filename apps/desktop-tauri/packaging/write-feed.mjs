#!/usr/bin/env node
/**
 * Write `latest-mac.yml`, the file every installed Mac app checks for updates.
 *
 *   node packaging/write-feed.mjs <version> <folder holding the two zips>
 *
 * Installed Electron copies and this app read the same file
 * (`crates/update/src/feed.rs`), so its shape is electron-builder's: the Intel
 * zip first and named again at the top level, which is what the oldest readers
 * take, and `arm64` in the other's name, which is how the rest choose.
 *
 * `minimumSystemVersion` is a Darwin kernel version: 22 is macOS 13, the
 * first with everything the meeting recorder asks for.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MINIMUM_DARWIN = "22.0.0";

export const zipName = (version, arch) => `Context-${version}${arch === "arm64" ? "-arm64" : ""}-mac.zip`;

/** The file's text. `zips` is `{ x64: Buffer, arm64: Buffer }`. */
export function feed(version, zips, releaseDate) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`${version} is not a release version`);
  const entry = (arch) => {
    const sha512 = createHash("sha512").update(zips[arch]).digest("base64");
    return { url: zipName(version, arch), sha512, size: zips[arch].length };
  };
  const entries = [entry("x64"), entry("arm64")];
  return [
    `version: ${version}`,
    "files:",
    ...entries.flatMap(({ url, sha512, size }) => [`  - url: ${url}`, `    sha512: ${sha512}`, `    size: ${size}`]),
    `path: ${entries[0].url}`,
    `sha512: ${entries[0].sha512}`,
    `releaseDate: '${releaseDate}'`,
    `minimumSystemVersion: ${MINIMUM_DARWIN}`,
    "",
  ].join("\n");
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const [version, folder] = process.argv.slice(2);
  if (!version || !folder) throw new Error("usage: write-feed.mjs <version> <folder>");
  const zip = (arch) => readFileSync(join(folder, zipName(version, arch)));
  const text = feed(version, { x64: zip("x64"), arm64: zip("arm64") }, new Date().toISOString());
  writeFileSync(join(folder, "latest-mac.yml"), text);
  console.log(text);
}

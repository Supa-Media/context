import assert from "node:assert/strict";
import { test } from "node:test";
import { feed, zipName } from "./write-feed.mjs";

const zips = { x64: Buffer.from("intel"), arm64: Buffer.from("apple") };

test("has every line an installed Electron copy looks for", () => {
  const text = feed("0.3.1", zips, "2026-12-24T00:00:00.000Z");
  assert.match(text, /^version: 0\.3\.1\nfiles:\n {2}- url: Context-0\.3\.1-mac\.zip\n/);
  assert.match(text, / {2}- url: Context-0\.3\.1-arm64-mac\.zip\n {4}sha512: [A-Za-z0-9+/]{86}==\n {4}size: 5\n/);
  assert.match(text, /\npath: Context-0\.3\.1-mac\.zip\n/);
  assert.match(text, /\nminimumSystemVersion: 22\.0\.0\n$/);
});

test("names the zips as the last Electron release did", () => {
  assert.equal(zipName("0.1.79", "arm64"), "Context-0.1.79-arm64-mac.zip");
  assert.equal(zipName("0.1.79", "x64"), "Context-0.1.79-mac.zip");
});

test("refuses a version that is not a plain release", () => {
  for (const version of ["v0.3.1", "0.3", "0.3.1-beta", "0.3.1\nfiles:"]) assert.throws(() => feed(version, zips, ""));
});

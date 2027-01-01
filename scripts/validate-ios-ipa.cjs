#!/usr/bin/env node

const { execFileSync } = require("node:child_process");
const { Buffer } = require("node:buffer");
const fs = require("node:fs");
const os = require("node:os");
const pathModule = require("node:path");
const plist = require("@expo/plist").default;

const HOST_BUNDLE_ID = "lc.context.mobile";
const EXTENSIONS = [
  { name: "ContextWidgets", suffix: ".widgets", point: "com.apple.widgetkit-extension" },
  { name: "ContextMessages", suffix: ".messages", point: "com.apple.message-payload-provider" },
  { name: "ContextAlerts", suffix: ".alerts", point: "com.apple.usernotifications.service" },
  { name: "ContextShare", suffix: ".share-extension", point: "com.apple.share-services" },
  { name: "ContextLive", suffix: ".ContextLive", point: "com.apple.widgetkit-extension" },
];
const APP_GROUP = `group.${HOST_BUNDLE_ID}`;

function validateInfoPlistXml(xml) {
  const info = parsePlistXml(xml, "IPA Info.plist is malformed");
  const version = info.CFBundleShortVersionString;
  const modes = info.UIBackgroundModes;
  const audio = Array.isArray(modes) && modes.includes("audio");
  if (typeof version !== "string" || !audio || info.NSSupportsLiveActivities !== true || info.CFBundleIdentifier !== HOST_BUNDLE_ID) {
    throw new Error(`IPA host is not Live Activity capable: bundle=${info.CFBundleIdentifier ?? "missing"}, audio=${audio}, live=${info.NSSupportsLiveActivities === true}`);
  }
  return { version, audio, info };
}

function validateIpa(path, options = {}) {
  let entries;
  try {
    execFileSync("unzip", ["-t", path], { stdio: "ignore" });
    const listing = execFileSync("unzip", ["-Z1", path], { encoding: "utf8" }).trim();
    entries = listing ? listing.split("\n") : [];
  } catch {
    throw new Error("IPA is not a valid ZIP archive");
  }
  validateZipEntries(entries);
  const plistEntries = entries.filter((entry) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(entry));
  if (plistEntries.length !== 1) throw new Error("IPA must contain exactly one Payload app Info.plist");
  const appRoot = plistEntries[0].slice(0, -"/Info.plist".length);
  const extensions = EXTENSIONS.map(({ name }) => name);
  for (const entry of entries) {
    if (!entry.startsWith(`${appRoot}/`)) continue;
    const relative = entry.slice(appRoot.length + 1);
    if (!/^(PlugIns|Extensions)\//.test(relative)) continue;
    const parts = relative.split("/");
    for (const [index, part] of parts.entries()) {
      if (!part.endsWith(".appex")) continue;
      const name = part.slice(0, -".appex".length);
      if (!extensions.includes(name)) throw new Error(`IPA contains unknown extension ${part}`);
      if (parts[0] !== "PlugIns" || index !== 1) throw new Error(`IPA must contain exactly one embedded ${part} in PlugIns`);
    }
  }
  const extensionPlists = extensions.map((name) => {
    const wanted = `${appRoot}/PlugIns/${name}.appex/Info.plist`;
    if (entries.filter((entry) => entry === wanted).length !== 1) {
      throw new Error(`IPA must contain exactly one embedded ${name}.appex`);
    }
    return wanted;
  });
  const archive = require("node:fs").readFileSync(path);
  const eocd = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("IPA ZIP central directory is missing");
  const count = archive.readUInt16LE(eocd + 10);
  const centralOffset = archive.readUInt32LE(eocd + 16);
  let cursor = centralOffset;
  const records = [];
  for (let i = 0; i < count; i++) {
    if (archive.readUInt32LE(cursor) !== 0x02014b50) throw new Error("IPA ZIP central directory is malformed");
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const name = archive.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    const madeBy = archive.readUInt8(cursor + 5);
    const mode = archive.readUInt32LE(cursor + 38) >>> 16;
    records.push({ name, regular: madeBy === 0 ? (archive.readUInt8(cursor + 38) & 0x10) === 0 : (mode & 0xf000) === 0x8000 });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  for (const wanted of [plistEntries[0], ...extensionPlists]) {
    const record = records.filter((candidate) => candidate.name === wanted);
    if (record.length !== 1 || !record[0].regular) throw new Error("IPA plist must be exactly one regular file");
  }
  const host = validateInfoPlistXml(readPlistXml(path, plistEntries[0]));
  for (const [index, { name, suffix, point }] of EXTENSIONS.entries()) {
    const extension = parsePlistXml(readPlistXml(path, extensionPlists[index]), `${name} Info.plist is malformed`);
    if (typeof extension.CFBundleName !== "string" || !extension.CFBundleName.trim()) {
      throw new Error(`${name} extension is missing CFBundleName`);
    }
    if (extension.CFBundleIdentifier !== HOST_BUNDLE_ID + suffix || extension.NSExtension?.NSExtensionPointIdentifier !== point) {
      throw new Error(`${name} extension has the wrong bundle id or extension point`);
    }
    if (
      typeof extension.CFBundleVersion !== "string" || !extension.CFBundleVersion.trim() ||
      extension.CFBundleVersion !== host.info.CFBundleVersion ||
      !host.version.trim() || extension.CFBundleShortVersionString !== host.version
    ) {
      throw new Error(`${name} extension version must exactly match its host app`);
    }
  }
  if (options.verifySignatures !== false) verifySignedPayload(path, appRoot);
  return { version: host.version, audio: host.audio, extensions };
}

function readPlistXml(archivePath, entry) {
  const binary = execFileSync("unzip", ["-p", archivePath, entry]);
  const source = binary.toString("utf8").trimStart();
  if (source.startsWith("<")) return source;
  if (process.platform !== "darwin") {
    throw new Error("binary IPA plist validation requires macOS");
  }
  try {
    return execFileSync("plutil", ["-convert", "xml1", "-o", "-", "-"], {
      input: binary,
      encoding: "utf8",
    });
  } catch {
    throw new Error("IPA plist could not be converted");
  }
}

function parsePlistXml(xml, message) {
  try {
    return plist.parse(xml);
  } catch {
    throw new Error(message);
  }
}

function verifySignedPayload(ipaPath, appRoot) {
  if (process.platform !== "darwin") {
    throw new Error("IPA signature validation requires macOS");
  }
  const root = fs.mkdtempSync(pathModule.join(os.tmpdir(), "context-ipa-"));
  try {
    execFileSync("unzip", ["-q", ipaPath, "-d", root]);
    const app = pathModule.join(root, appRoot);
    const targets = [app, ...EXTENSIONS.map(({ name }) => pathModule.join(app, "PlugIns", `${name}.appex`))];
    runAppleTool("codesign", ["--verify", "--deep", "--strict", app], { stdio: "ignore" });
    const signedGroups = targets.map((target) => {
      const xml = runAppleTool("codesign", ["-d", "--entitlements", ":-", target], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      const entitlements = parsePlistXml(xml, "IPA signed entitlements are malformed");
      return entitlements["com.apple.security.application-groups"];
    });
    const provisionedGroups = targets.map((target) => {
      const profile = pathModule.join(target, "embedded.mobileprovision");
      const xml = runAppleTool("security", ["cms", "-D", "-i", profile], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      return parsePlistXml(xml, "IPA provisioning profile is malformed").Entitlements?.["com.apple.security.application-groups"];
    });
    for (const [index, { name }] of EXTENSIONS.entries()) {
      if (![signedGroups[0], provisionedGroups[0], signedGroups[index + 1], provisionedGroups[index + 1]].every(hasExactAppGroup)) {
        throw new Error(`host and ${name} signatures must share exactly the Context App Group`);
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function runAppleTool(command, args, options) {
  try {
    return execFileSync(command, args, options);
  } catch {
    throw new Error("IPA code signature or provisioning profile is invalid");
  }
}

function hasExactAppGroup(value) {
  return Array.isArray(value) && value.length === 1 && value[0] === APP_GROUP;
}

function validateZipEntries(entries) {
  for (const entry of entries) if (entry.includes("\\") || entry.includes("\0") || entry.startsWith("/") || entry.split("/").includes("..") || entry.split("/").includes(".")) throw new Error("IPA contains an unsafe ZIP entry path");
  const appRoots = new Set(entries.map((entry) => entry.match(/^Payload\/([^/]+\.app)(?:\/|$)/)?.[1]).filter(Boolean));
  if (appRoots.size !== 1) throw new Error("IPA must contain exactly one top-level Payload app");
}

if (require.main === module) {
  const result = validateIpa(process.argv[2]);
  console.log(`iOS IPA validated: ${result.version}, background audio, signed extensions: ${result.extensions.join(", ")}`);
}

module.exports = { hasExactAppGroup, validateInfoPlistXml, validateIpa, validateZipEntries };

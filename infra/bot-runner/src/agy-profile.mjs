// The native CLI owns a temporary home, recreated from the vault for each run.
// The vault receives an authenticated, opaque profile, never parsed OAuth data.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import {
  lstatSync,
  mkdirSync,
  rmSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const limit = 512 * 1024;
const skip =
  /^(?:log|logs|builtin|updater|cache|conversations?|implicit|brain|artifacts?|extensions|plugins|skills|history|recordings|rules|mcp_config\.json|settings\.json|.*\.(?:log|lock|db.*))$/i;
function valid(name) {
  return (
    typeof name === "string" &&
    name.length < 320 &&
    name
      .split("/")
      .every(
        (p) =>
          /^[a-zA-Z0-9_.@+ -]+$/.test(p) &&
          p !== "." &&
          p !== ".." &&
          !skip.test(p),
      )
  );
}

export function seal(home, key) {
  const files = [];
  let total = 0;
  function collect(prefix) {
    for (const item of readdirSync(join(home, prefix), {
      withFileTypes: true,
    })) {
      const name = prefix ? prefix + "/" + item.name : item.name;
      if (!valid(name)) continue;
      if (item.isDirectory()) collect(name);
      if (!item.isFile()) continue;
      const path = join(home, name);
      total += statSync(path).size;
      if (total > limit || files.length >= 128)
        throw Error("Profile too large");
      files.push([name, readFileSync(path).toString("base64")]);
    }
  }
  collect("");
  if (!files.length) throw Error("Empty profile");
  const nonce = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    Buffer.from(key, "base64"),
    nonce,
  );
  const data = cipher.update(gzipSync(JSON.stringify(files)));
  const sealed = Buffer.concat([
    nonce,
    data,
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
  if (sealed.length > 96000) throw Error("Profile too large");
  return sealed;
}

export function restore(home, key, sealed) {
  const data = Buffer.from(sealed, "base64");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(key, "base64"),
    data.subarray(0, 12),
  );
  cipher.setAuthTag(data.subarray(-16));
  const plain = Buffer.concat([
    cipher.update(data.subarray(12, -16)),
    cipher.final(),
  ]);
  const files = JSON.parse(gunzipSync(plain, { maxOutputLength: limit * 2 }));
  for (const [name, value] of files) {
    if (!valid(name)) throw Error("Invalid profile");
    const path = join(home, name);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, Buffer.from(value, "base64"), {
      flag: "wx",
      mode: 0o600,
    });
  }
}
// Compare whole files without parsing credentials or recording their contents.
// Only hash workspace files with a matching size. Never follow project symlinks.
function checkCopies(profile, home) {
  const sizes = new Set();
  const hashes = new Set();
  const digest = path => createHash("sha256").update(readFileSync(path)).digest("hex");
  function visit(root, prefix, collecting) {
    for (const name of readdirSync(join(root, prefix))) {
      const relative = join(prefix, name);
      const path = join(root, relative);
      const file = lstatSync(path);
      if (file.isDirectory()) {
        visit(root, relative, collecting);
      } else if (file.isFile() && file.size) {
        if (collecting) {
          if (file.nlink > 1) throw Error("Linked profile file");
          if (valid(relative) && file.size >= 16 && file.size <= limit) {
            sizes.add(file.size);
            hashes.add(digest(path));
          }
        } else if (sizes.has(file.size) && hashes.has(digest(path))) {
          throw Error("Profile copy");
        }
      }
    }
  }
  if (!lstatSync(profile).isDirectory()) throw Error("Invalid profile directory");
  visit(profile, "", true);
  if (sizes.size) visit(home, "", false);
}

function requireAbsent(path) {
  try {
    lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  throw Error("Profile remains");
}

export function cleanProfile(profile, home) {
  checkCopies(profile, home);
  rmSync(profile, { recursive: true });
  requireAbsent(profile);
  // Refuse an unexpected second CLI home instead of deleting user workspace data.
  for (const name of [".gemini", ".antigravity", ".config/gcloud"]) {
    requireAbsent(join(home, name));
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { HOME, PROFILE_KEY, PROFILE_DATA } = process.env;
    if (process.argv[2] === "clean") cleanProfile(process.argv[3], HOME);
    else if (process.argv[2] === "restore") restore(HOME, PROFILE_KEY, PROFILE_DATA);
    else if (process.argv[2] === "seal")
      process.stdout.write(seal(HOME, PROFILE_KEY));
    else process.exitCode = 2;
  } catch {
    process.exitCode = 1;
  }
}

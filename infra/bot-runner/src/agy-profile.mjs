// Only installed on a fresh, trusted container. The native CLI owns its files.
// The vault receives an authenticated, opaque profile, never parsed OAuth data.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import {
  mkdirSync,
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
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { HOME, PROFILE_KEY, PROFILE_DATA } = process.env;
    if (process.argv[2] === "restore") restore(HOME, PROFILE_KEY, PROFILE_DATA);
    else if (process.argv[2] === "seal")
      process.stdout.write(seal(HOME, PROFILE_KEY));
    else process.exitCode = 2;
  } catch {
    process.exitCode = 1;
  }
}

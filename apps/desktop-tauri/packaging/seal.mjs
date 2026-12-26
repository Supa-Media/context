#!/usr/bin/env node
/**
 * Encrypt a file to one person's key, so that a run anybody can read may carry it.
 *
 *   node seal.mjs keys <folder>            makes public.txt, one line to hand out, and private.txt
 *   node seal.mjs check <public>           fails unless it is a key this seals to
 *   node seal.mjs seal <public> <file>     writes <file>.sealed
 *   node seal.mjs open <private.txt> <file.sealed> <file>
 *
 * A sealed file is MAGIC, a new AES key wrapped with RSA-OAEP, a nonce, the
 * AES-256-GCM text and its tag. A changed byte anywhere and it does not open.
 */
import { constants, createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, privateDecrypt, publicEncrypt, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const MAGIC = Buffer.from("context-seal-1\n");
const BITS = 3072;
const WRAPPED = BITS / 8;
const oaep = (key) => ({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" });

export function makeKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: BITS });
  return {
    publicLine: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privateLine: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
  };
}

export function readPublic(line) {
  let key;
  try {
    key = createPublicKey({ key: Buffer.from((line ?? "").trim(), "base64"), type: "spki", format: "der" });
  } catch {
    throw new Error("there is no key to seal to");
  }
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength !== BITS) throw new Error(`the key to seal to is not RSA of ${BITS} bits`);
  return key;
}

export function seal(line, plain) {
  const to = readPublic(line);
  const secret = randomBytes(32);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret, nonce);
  cipher.setAAD(MAGIC);
  const text = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, publicEncrypt(oaep(to), secret), nonce, text, cipher.getAuthTag()]);
}

export function open(line, sealed) {
  const start = MAGIC.length + WRAPPED;
  if (sealed.length < start + 28 || !sealed.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("this is not a sealed file");
  const key = createPrivateKey({ key: Buffer.from(line.trim(), "base64"), type: "pkcs8", format: "der" });
  const secret = privateDecrypt(oaep(key), sealed.subarray(MAGIC.length, start));
  const cipher = createDecipheriv("aes-256-gcm", secret, sealed.subarray(start, start + 12));
  cipher.setAAD(MAGIC);
  cipher.setAuthTag(sealed.subarray(-16));
  return Buffer.concat([cipher.update(sealed.subarray(start + 12, -16)), cipher.final()]);
}

function main([what, first, second, third]) {
  if (what === "keys") {
    mkdirSync(first, { recursive: true });
    const { publicLine, privateLine } = makeKeys();
    writeFileSync(join(first, "public.txt"), publicLine);
    writeFileSync(join(first, "private.txt"), privateLine, { mode: 0o600, flag: "wx" });
  } else if (what === "check") readPublic(first);
  else if (what === "seal") writeFileSync(`${second}.sealed`, seal(first, readFileSync(second)));
  else if (what === "open") writeFileSync(third, open(readFileSync(first, "utf8"), readFileSync(second)), { mode: 0o600 });
  else throw new Error("keys, check, seal or open");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    // Never the key, or what was in the file.
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}

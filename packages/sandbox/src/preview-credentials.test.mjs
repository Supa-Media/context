import { envFileContent } from "./convex-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { derivePreviewCredentials, previewJwtKeys } from "./preview-credentials.mjs";

const root = "0123456789abcdef0123456789abcdef";

test("preview credentials are scoped to the PR and purpose", () => {
  const first = derivePreviewCredentials("42", root);
  const second = derivePreviewCredentials("43", root);
  assert.deepEqual(first, derivePreviewCredentials("42", root));
  assert.equal(first.AGENT_WORKER_SECRET, "f0141c0ae01b57d28972d3036f49663386c63d246d5ccc066f503e671b6425c5");
  assert.equal(new Set([...Object.values(first), ...Object.values(second)]).size, 8);
  assert.equal(Buffer.from(first.STORAGE_SECRET_ENCRYPTION_KEY, "base64").length, 32);
  for (const pr of ["", "042", "0", "42\n", "42999999"]) assert.throws(() => derivePreviewCredentials(pr, root), /PR/);
  assert.throws(() => derivePreviewCredentials("42", "é".repeat(15)), /32 bytes/);
  assert.doesNotThrow(() => derivePreviewCredentials("42", "é".repeat(16)));
});

test("the JWT key is a fresh RS256 PKCS8 key with a public-only JWKS", () => {
  const { JWT_PRIVATE_KEY, JWKS } = previewJwtKeys();
  assert.equal(createPrivateKey(JWT_PRIVATE_KEY).asymmetricKeyType, "rsa");
  const [jwk] = JSON.parse(JWKS).keys;
  assert.equal(jwk.alg, "RS256");
  assert.equal(jwk.use, "sig");
  assert.equal(jwk.d, undefined);
  const publicKey = createPublicKey({ key: jwk, format: "jwk" });
  const data = Buffer.from("preview jwt signing check");
  assert.ok(verify("sha256", data, publicKey, sign("sha256", data, JWT_PRIVATE_KEY)));
  assert.notEqual(JWKS, previewJwtKeys().JWKS);
});

test("the CLI masks every value and appends all six scoped fields, including multiline PEM", (t) => {
  const temp = mkdtempSync(join(tmpdir(), "preview-credentials-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const githubEnv = join(temp, "env");
  const cli = fileURLToPath(new URL("./preview-credentials.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [cli], {
    env: { PR: "42", PREVIEW_AUTH_ROOT: root, GITHUB_ENV: githubEnv },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const content = readFileSync(githubEnv, "utf8");
  const values = Object.fromEntries([...content.matchAll(/^SCOPED_([A-Z_]+)<<(preview-[a-f0-9-]+)\n([\s\S]*?)\n\2$/gm)]
    .map(([, name, , value]) => [name, value]));
  assert.equal(Object.keys(values).length, 6);
  for (const [name, value] of Object.entries(derivePreviewCredentials("42", root))) assert.equal(values[name], value);
  assert.match(values.JWT_PRIVATE_KEY, /\n-----END PRIVATE KEY-----$/);
  assert.doesNotThrow(() => envFileContent(values));
  const masks = result.stdout.trimEnd().split("\n");
  assert.equal(masks.length, 6);
  for (const value of Object.values(values)) assert.ok(masks.includes(`::add-mask::${value.replaceAll("\n", "%0A")}`));
  assert.ok(!result.stdout.includes(root));
  assert.ok(!content.includes(root));
});

import { createHmac, generateKeyPairSync, randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { PR_PATTERN } from "./config.mjs";

export function derivePreviewCredentials(pr, root) {
  if (typeof pr !== "string" || !PR_PATTERN.test(pr)) throw new Error("PR must be a valid pull request number");
  if (typeof root !== "string" || Buffer.byteLength(root, "utf8") < 32) {
    throw new Error("PREVIEW_AUTH_ROOT must be at least 32 bytes");
  }
  const derive = (name, encoding) => createHmac("sha256", root)
    .update(JSON.stringify(["context-preview-v1", `pr${pr}`, name]))
    .digest(encoding);
  return {
    GATEWAY_SECRET: derive("GATEWAY_SECRET", "hex"),
    AGENT_WORKER_SECRET: derive("AGENT_WORKER_SECRET", "hex"),
    EMAIL_WORKER_SECRET: derive("EMAIL_WORKER_SECRET", "hex"),
    STORAGE_SECRET_ENCRYPTION_KEY: derive("STORAGE_SECRET_ENCRYPTION_KEY", "base64"),
  };
}

export function previewJwtKeys() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    JWT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).trimEnd(),
    JWKS: JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), use: "sig", alg: "RS256" }] }),
  };
}

function writePreviewCredentials({ PR, PREVIEW_AUTH_ROOT, GITHUB_ENV }) {
  if (!GITHUB_ENV) throw new Error("GITHUB_ENV must be set");
  const values = { ...derivePreviewCredentials(PR, PREVIEW_AUTH_ROOT), ...previewJwtKeys() };
  const records = Object.entries(values).map(([name, value]) => {
    const masked = value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
    process.stdout.write(`::add-mask::${masked}\n`);
    const delimiter = `preview-${randomUUID()}`;
    return `SCOPED_${name}<<${delimiter}\n${value}\n${delimiter}\n`;
  });
  try {
    appendFileSync(GITHUB_ENV, records.join(""), { mode: 0o600 });
  } catch {
    throw new Error("could not write preview credentials to GITHUB_ENV");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    writePreviewCredentials(process.env);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}

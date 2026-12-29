// Serve versioned, same-origin assets. The existing shell worker caches /assets/.
// Bump speech-v1 in the client too whenever any bytes change.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../apps/mobile/", import.meta.url));
const out = join(root, "public/assets/speech-v1");
const tmp = mkdtempSync(join(tmpdir(), "context-speech-"));
const model = "https://huggingface.co/onnx-community/whisper-tiny/resolve/ff4177021cc41f7db950912b73ea4fdf7d01d8e7/";
const files = {
  "config.json": "46aeea0a406afbeb563fc8e59ca10609203df4299af6a83f73752fef369efd2d",
  "generation_config.json": "f5c67e5a4f7102f8cb4d058bc95da276bbc19eeec997267c3bb0f25ef68facd1",
  "onnx/decoder_model_merged_quantized.onnx": "25e807a962b6349356d0ea5d0dfe530b7e5bf0e2a484aeca0359d03143faddd3",
  "onnx/encoder_model.onnx": "6642befb640f950d4a8cbbd17834d59e7e75f575b81ccf213e06b050623ab1dd",
  "preprocessor_config.json": "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
  "tokenizer.json": "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
  "tokenizer_config.json": "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce",
};

function download(url, hash) {
  const path = join(tmp, hash);
  execFileSync("curl", ["-fsSL", "--retry", "3", "--max-time", "180", url, "-o", path]);
  const bytes = readFileSync(path);
  if (createHash("sha256").update(bytes).digest("hex") !== hash) throw Error("Unexpected speech asset " + url);
  return bytes;
}
try {
  mkdirSync(join(out, "model/onnx"), { recursive: true });
  const tarball = download("https://registry.npmjs.org/@huggingface/transformers/-/transformers-3.8.1.tgz",
    "207714c36765b87accfd9b7b0672c3505805af97140990e0d9f8ac6e3cd5471e");
  writeFileSync(join(out, "transformers-license.txt"),
    execFileSync("tar", ["-xzOf", "-", "package/LICENSE"], { input: tarball }));
  for (const name of ["transformers.min.js", "ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"]) {
    const bytes = execFileSync("tar", ["-xzOf", "-", "package/dist/" + name], { input: tarball, maxBuffer: 32 << 20 });
    writeFileSync(join(out, name), bytes);
  }
  for (const [name, hash] of Object.entries(files)) {
    const bytes = download(model + name, hash);
    const dest = join(out, "model", name);
    // The static host has a 25 MiB limit per file.
    if (bytes.length > 25 << 20) {
      writeFileSync(dest + ".0", bytes.subarray(0, 16 << 20));
      writeFileSync(dest + ".1", bytes.subarray(16 << 20));
    } else writeFileSync(dest, bytes);
  }
  copyFileSync(fileURLToPath(new URL("../packages/recordings/whisper.worker.mjs", import.meta.url)), join(out, "worker.js"));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

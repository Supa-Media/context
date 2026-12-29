// Dedicated worker. All code, weights and inference stay on this origin.
import { pipeline, env } from "./transformers.min.js";

const root = new URL("./", self.location.href).href;
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = root;
env.useBrowserCache = false; // /assets/ is already owned by the app shell.
env.backends.onnx.wasm.wasmPaths = root;
env.backends.onnx.wasm.numThreads = 1;
const get = self.fetch.bind(self);
const decoder = root + "model/onnx/decoder_model_merged_quantized.onnx";
self.fetch = async (input, options) => {
  const url = new URL(input.url ?? input, root).href;
  if (!url.startsWith(root)) throw Error("Unexpected speech resource");
  if (url !== decoder && url !== root + "model/onnx/encoder_model.onnx") return get(input, options);
  const parts = await Promise.all([0, 1].map(async i => {
    const response = await get(url + "." + i, options);
    if (!response.ok) throw Error("Missing speech model");
    return response.arrayBuffer();
  }));
  return new Response(new Blob(parts, { type: "application/octet-stream" }));
};

let engine;
let gpu = !!navigator.gpu;
async function run(samples) {
  engine ??= await pipeline("automatic-speech-recognition", "model", {
    // The quantized GPU encoder produced nonsense without raising an error.
    device: gpu ? { encoder_model: "webgpu", decoder_model_merged: "wasm" } : "wasm",
    dtype: { encoder_model: "fp32", decoder_model_merged: "q8" },
    local_files_only: true,
  });
  if (!samples) return "";
  const result = await engine(samples, { task: "transcribe", chunk_length_s: 25, stride_length_s: 3 });
  if (typeof result.text !== "string") throw Error("No transcript");
  return result.text;
}

self.onmessage = async ({ data }) => {
  try {
    let text;
    try {
      text = await run(data.samples);
    } catch (error) {
      if (!gpu) throw error;
      gpu = false;
      await engine?.dispose().catch(() => {});
      engine = undefined;
      text = await run(data.samples);
    }
    self.postMessage({ text });
  } catch {
    self.postMessage({ error: true });
  }
};

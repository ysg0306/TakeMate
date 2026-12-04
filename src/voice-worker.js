import { voiceOutput } from "./voice-math.js?v=voice-1";

const RUNTIME = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/";
let ort, model;
self.onmessage = async ({ data }) => {
  const { id, type } = data;
  let tensor, output;
  try {
    if (type === "load") {
      ort = await import(RUNTIME + "ort.wasm.min.mjs");
      ort.env.wasm.wasmPaths = RUNTIME;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      model = await ort.InferenceSession.create(new URL("../models/wav2small.onnx", import.meta.url).href,
        { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
      self.postMessage({ id, result: "ready" });
      return;
    }
    if (!model) throw new Error("음성 모델을 먼저 준비해 주세요.");
    tensor = new ort.Tensor("float32", data.pcm, [1, data.pcm.length]);
    output = await model.run({ [model.inputNames[0]]: tensor });
    self.postMessage({ id, result: voiceOutput(output[model.outputNames[0]].data) });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  } finally {
    tensor?.dispose();
    if (output) Object.values(output).forEach(value => value.dispose());
  }
};

import { koreanOutput, voiceOutput } from "./voice-math.js?v=korean-1";

const RUNTIME = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/";
let ort, dimensions, classifier;

async function loadKorean(id) {
  const base = new URL("../models/korean-ser/", import.meta.url);
  const response = await fetch(new URL("manifest.json?v=korean-1", base));
  if (!response.ok) throw new Error("한국어 모델 목록을 불러오지 못했어요.");
  const manifest = await response.json();
  const total = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
  let loaded = 0, cache, lastProgress = -1;
  try { cache = await caches.open("takemate-korean-model-v1"); } catch { /* caching is optional */ }
  const externalData = [];
  let graph;
  for (const file of manifest.files) {
    const url = new URL(file.name, base).href;
    const key = url + "?sha=" + file.sha256;
    let response = await cache?.match(key);
    const cached = Boolean(response);
    response ??= await fetch(url);
    if (!response.ok) throw new Error("한국어 모델 다운로드 실패. 연결을 확인하거나 경량 모드로 바꿔 주세요.");
    const bytes = new Uint8Array(file.bytes);
    const reader = response.body.getReader();
    let offset = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.length) throw new Error("한국어 모델 파일 크기가 올바르지 않아요.");
      bytes.set(value, offset);
      offset += value.length;
      const progress = Math.round((loaded + offset) / total * 100);
      if (progress !== lastProgress) { self.postMessage({ id, progress }); lastProgress = progress; }
    }
    if (offset !== file.bytes) throw new Error("한국어 모델이 덜 내려받아졌어요. 다시 시도해 주세요.");
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), value => value.toString(16).padStart(2, "0")).join("");
    if (digest !== file.sha256) { await cache?.delete(key); throw new Error("한국어 모델 무결성 확인에 실패했어요. 다시 시도해 주세요."); }
    if (cache && !cached) {
      try { await cache.put(key, new Response(bytes)); } catch { /* quota does not block analysis */ }
    }
    loaded += file.bytes;
    if (file.name === "model.onnx") graph = bytes;
    else externalData.push({ path: file.name, data: bytes });
  }
  self.postMessage({ id, progress: 100, preparing: true });
  return ort.InferenceSession.create(graph, { executionProviders: ["wasm"], graphOptimizationLevel: "all", externalData });
}

async function predict(session, tensor, convert) {
  let output;
  try {
    output = await session.run({ [session.inputNames[0]]: tensor });
    return convert(output[session.outputNames[0]].data);
  } finally {
    if (output) Object.values(output).forEach(value => value.dispose());
  }
}
self.onmessage = async ({ data }) => {
  const { id, type } = data;
  let tensor;
  try {
    if (type === "load") {
      ort = await import(RUNTIME + "ort.wasm.min.mjs");
      ort.env.wasm.wasmPaths = RUNTIME;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      dimensions = await ort.InferenceSession.create(new URL("../models/wav2small.onnx", import.meta.url).href,
        { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
      classifier = data.mode === "korean" ? await loadKorean(id) : null;
      self.postMessage({ id, result: "ready" });
      return;
    }
    if (!dimensions) throw new Error("음성 모델을 먼저 준비해 주세요.");
    const started = performance.now();
    tensor = new ort.Tensor("float32", data.pcm, [1, data.pcm.length]);
    const result = await predict(dimensions, tensor, voiceOutput);
    if (classifier) Object.assign(result, await predict(classifier, tensor, koreanOutput));
    result.inferenceMs = performance.now() - started;
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  } finally {
    tensor?.dispose();
  }
};

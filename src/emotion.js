import { modelOutput } from "./affect.js?v=face-seven-1";

const RUNTIME = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/";
const SIZE = 224;
const mean = [.485, .456, .406];
const deviation = [.229, .224, .225];

export function rgbTensor(rgba) {
  if (rgba.length !== SIZE * SIZE * 4) throw new Error("표정 분석 이미지 크기가 올바르지 않아요.");
  const plane = SIZE * SIZE;
  const data = new Float32Array(plane * 3);
  for (let pixel = 0; pixel < plane; pixel++) {
    for (let channel = 0; channel < 3; channel++) {
      data[channel * plane + pixel] = (rgba[pixel * 4 + channel] / 255 - mean[channel]) / deviation[channel];
    }
  }
  return data;
}

export function faceBounds(points, width, height) {
  if (!points?.length || !width || !height) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    minX = Math.min(minX, point.x * width);
    maxX = Math.max(maxX, point.x * width);
    minY = Math.min(minY, point.y * height);
    maxY = Math.max(maxY, point.y * height);
  }
  const paddingX = (maxX - minX) * .06;
  const paddingY = (maxY - minY) * .04;
  const x = Math.max(0, minX - paddingX), y = Math.max(0, minY - paddingY);
  const w = Math.min(width, maxX + paddingX) - x, h = Math.min(height, maxY + paddingY) - y;
  return w >= 40 && h >= 40 ? { x, y, width: w, height: h } : null;
}

export class FaceEmotion {
  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.canvas.height = SIZE;
    this.context = this.canvas.getContext("2d", { willReadFrequently: true });
  }

  async load() {
    this.ort = await import(RUNTIME + "ort.wasm.min.mjs");
    this.ort.env.wasm.wasmPaths = RUNTIME;
    this.ort.env.wasm.numThreads = 1;
    this.ort.env.wasm.proxy = false;
    this.session = await this.ort.InferenceSession.create(
      new URL("../models/enet_b0_8_va_mtl.onnx", import.meta.url).href,
      { executionProviders: ["wasm"], graphOptimizationLevel: "all" }
    );
  }

  async predict(source, bounds) {
    this.context.clearRect(0, 0, SIZE, SIZE);
    this.context.drawImage(source, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, SIZE, SIZE);
    const input = rgbTensor(this.context.getImageData(0, 0, SIZE, SIZE).data);
    const tensor = new this.ort.Tensor("float32", input, [1, 3, SIZE, SIZE]);
    let result;
    try {
      result = await this.session.run({ [this.session.inputNames[0]]: tensor });
      return modelOutput(result[this.session.outputNames[0]].data);
    } finally {
      tensor.dispose();
      if (result) Object.values(result).forEach(value => value.dispose());
      this.context.clearRect(0, 0, SIZE, SIZE);
    }
  }
}
